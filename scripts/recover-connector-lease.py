#!/usr/bin/env python3
"""Clear durable connector leases after their managed systemd containment stops."""
import argparse
import fcntl
import json
import os
from pathlib import Path, PurePosixPath
import re
import socket
import stat
import subprocess
import sys
import tempfile

DATA = Path("/var/lib/xhs-mcp")
CGROUP = Path("/sys/fs/cgroup")
PRODUCERS = ("xhs-operator.service", "xhs-login-agent.service", "xhs-dm-agent.service")
UUID = re.compile(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")
LEASE_ID = re.compile(r"[a-f0-9]{32}")
INSTANCE = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]*")


def show(unit):
    output = subprocess.check_output(["systemctl", "show", "-p", "LoadState", "-p", "ActiveState", "-p", "KillMode", "-p", "ControlGroup", "-p", "Delegate", unit], text=True)
    return dict(line.split("=", 1) for line in output.splitlines() if "=" in line)


def systemctl(action, units):
    if units:
        subprocess.run(["systemctl", action, *units], check=True)


def checked_group(raw, units):
    if not isinstance(raw, str) or not raw.startswith("/system.slice/") or "//" in raw:
        raise ValueError("owner has no managed systemd containment")
    path = PurePosixPath(raw)
    if str(path) != raw or ".." in path.parts or path.name not in units:
        raise ValueError("owner is outside the selected connector service groups")
    return path


def empty_group(path, root=CGROUP):
    """The kernel's cgroup v2 populated bit includes all descendant cgroups."""
    folder = root.joinpath(*path.parts[1:])
    try:
        raw = (folder / "cgroup.events").read_text()
    except FileNotFoundError:
        return not folder.exists()  # removed cgroups cannot contain tasks
    return [line for line in raw.splitlines() if line.startswith("populated ")] == ["populated 0"]


def read_owner(lock):
    if not stat.S_ISDIR(lock.lstat().st_mode) or lock.is_symlink():
        raise ValueError("operation lease path is not a private directory")
    fd = os.open(lock / "owner.json", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as file:
        info = os.fstat(file.fileno())
        if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= 4096:
            raise ValueError("operation owner metadata is invalid")
        return file.read(4097)


def verify_owner(raw, lease_id, units):
    owner = json.loads(raw)
    if (not isinstance(owner, dict) or owner.get("version") != 2 or not isinstance(lease_id, str)
            or not LEASE_ID.fullmatch(lease_id) or owner.get("lease_id") != lease_id
            or owner.get("host") != socket.gethostname() or not isinstance(owner.get("boot_id"), str)
            or not UUID.fullmatch(owner["boot_id"])):
        raise ValueError("lease ID changed, or managed host/boot evidence is unavailable; keep the lease held")
    return checked_group(owner.get("cgroup"), units)


def retire_lock(lock, raw):
    if read_owner(lock) != raw:
        raise ValueError("operation owner changed while stopping connector services")
    if {entry.name for entry in lock.iterdir()} != {"owner.json"}:
        raise ValueError("unexpected files in operation lease")
    quarantine = Path(tempfile.mkdtemp(prefix=".connector-retired-", dir=lock.parent))
    try:
        os.rename(lock, quarantine)
    except OSError:
        quarantine.rmdir()
        raise
    (quarantine / "owner.json").unlink()
    quarantine.rmdir()


def recover_shared_leases(selected_account, groups):
    retired = []
    group_paths = {str(group) for group in groups}
    for account in sorted(DATA.iterdir()):
        if account == selected_account or not INSTANCE.fullmatch(account.name) or account.is_symlink() or not account.is_dir():
            continue
        lock = account / ".connector-operation.lock"
        try:
            raw = read_owner(lock)
            owner = json.loads(raw)
        except FileNotFoundError:
            continue
        except (OSError, ValueError):
            print(f"{account.name}: lease metadata unavailable; inspect before recovery", file=sys.stderr)
            continue
        group_path = owner.get("cgroup") if isinstance(owner, dict) else None
        if not isinstance(group_path, str) or group_path not in group_paths:
            continue
        try:
            group = verify_owner(raw, owner.get("lease_id"), PRODUCERS)
            if not empty_group(group):
                raise ValueError("the shared owner group is populated again")
            retire_lock(lock, raw)
        except (OSError, ValueError) as error:
            print(f"{account.name}: shared lease still held. Check the recorded group and retry recovery. {error}", file=sys.stderr)
            continue
        retired.append(account.name)
        print(f"{account.name}: retired a shared lease after verified containment shutdown")
    return retired


def recover(instance, lease_id):
    account = DATA / instance
    if account.resolve() != account or not account.is_dir():
        raise ValueError("account state path is missing or aliased")
    if not (CGROUP / "cgroup.controllers").is_file():
        raise ValueError("unified cgroup v2 is required")
    lock = account / ".connector-operation.lock"
    selected = f"xhs-mcp@{instance}.service"
    units = (*PRODUCERS, selected)
    raw = read_owner(lock)
    recorded_group = verify_owner(raw, lease_id, units)
    before = {unit: show(unit) for unit in units}
    groups = {recorded_group}
    for unit, details in before.items():
        if details.get("LoadState") != "loaded" or details.get("KillMode") != "control-group" or details.get("Delegate") != "no":
            raise ValueError(f"{unit} must be loaded with KillMode=control-group and Delegate=no")
        if details.get("ActiveState") not in ("active", "inactive", "failed"):
            raise ValueError(f"{unit} is changing state; try again after it settles")
        if details.get("ControlGroup"):
            groups.add(checked_group(details["ControlGroup"], (unit,)))
    # Stop the producer first. Capture any remaining shared-owner leases
    # after stop, including jobs the agents accepted while shutdown began.
    try:
        systemctl("stop", PRODUCERS[:1])
        systemctl("stop", (*PRODUCERS[1:], selected))
        for unit in units:
            stopped = show(unit)
            if stopped.get("ActiveState") not in ("inactive", "failed"):
                raise ValueError(f"{unit} has not stopped; lease left in place")
            if stopped.get("ControlGroup"):
                groups.add(checked_group(stopped["ControlGroup"], (unit,)))
        if not all(empty_group(group) for group in groups):
            raise ValueError("a connector service cgroup still contains processes; lease left in place")
        shared_groups = {group for group in groups if group.name in PRODUCERS}
        # Recover other accounts even if the selected owner completed while
        # stopping and has already removed its own lock.
        retired = recover_shared_leases(account, shared_groups)
        if lock.exists():
            retire_lock(lock, raw)
        return [instance, *retired]
    finally:
        # Always restore previously active units, including on validation
        # failure. Order dependencies before the console starts producing jobs.
        restore_failed = False
        for group in ((selected, *PRODUCERS[1:]), PRODUCERS[:1]):
            try:
                systemctl("start", tuple(unit for unit in group if before[unit]["ActiveState"] == "active"))
            except subprocess.CalledProcessError:
                restore_failed = True
                print("Service restoration failed; inspect systemctl status before resuming connector work.", file=sys.stderr)
        if restore_failed and sys.exc_info()[0] is None:
            raise ValueError("lease was cleared, but one or more previously active services need manual restart")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("instance", help="exact deployed MCP instance name")
    parser.add_argument("lease_id", help="exact lease_id observed in the private owner.json")
    args = parser.parse_args()
    if os.geteuid() != 0:
        parser.error("run on the connector host as root")
    if not INSTANCE.fullmatch(args.instance) or not LEASE_ID.fullmatch(args.lease_id):
        parser.error("invalid instance or lease ID")
    try:
        fd = os.open("/run/lock/xhs-connector-recovery.lock", os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "w") as mutex:
            fcntl.flock(mutex, fcntl.LOCK_EX | fcntl.LOCK_NB)
            recovered = recover(args.instance, args.lease_id)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(f"Connector lease recovery refused: {error}")
    print("Verified recovery for " + ", ".join(recovered) + ". Inspect any unknown deliveries before further outreach.")


if __name__ == "__main__":
    main()
