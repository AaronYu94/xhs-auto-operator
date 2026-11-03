"""Offline tests: never invoke systemctl or inspect actual account directories."""
import importlib.util
import json
from pathlib import Path
import socket
import tempfile
import unittest
from unittest.mock import patch

module_file = Path(__file__).resolve().parents[3] / "scripts/recover-connector-lease.py"
spec = importlib.util.spec_from_file_location("recovery", module_file)
recovery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(recovery)
LEASE = "1" * 32
INSTANCE = "slot2"
SELECTED = f"xhs-mcp@{INSTANCE}.service"


class RecoveryTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.data = self.root / "accounts"
        self.group = self.root / "cgroup"
        self.lock = self.data / INSTANCE / ".connector-operation.lock"
        self.lock.mkdir(parents=True)
        self.group.mkdir()
        (self.group / "cgroup.controllers").touch()
        self.owner = {
            "version": 2, "lease_id": LEASE, "pid": 99999999, "host": socket.gethostname(),
            "boot_id": "01234567-89ab-cdef-0123-456789abcdef",
            "cgroup": f"/system.slice/{SELECTED}",
        }
        self.states = {unit: "active" for unit in (*recovery.PRODUCERS, SELECTED)}
        self.actions = []

    def write_owner(self):
        (self.lock / "owner.json").write_text(json.dumps(self.owner))

    def fake_show(self, unit):
        return {"LoadState": "loaded", "ActiveState": self.states[unit], "KillMode": "control-group", "Delegate": "no",
                "ControlGroup": f"/system.slice/{unit}"}

    def fake_systemctl(self, action, units):
        self.actions.append((action, units))
        for unit in units:
            self.states[unit] = "inactive" if action == "stop" else "active"

    def run_recovery(self, populated=False):
        self.write_owner()
        with patch.multiple(recovery, DATA=self.data, CGROUP=self.group, show=self.fake_show,
                            systemctl=self.fake_systemctl, empty_group=lambda group: not populated):
            return recovery.recover(INSTANCE, LEASE)

    def test_live_descendant_prevents_recovery_despite_missing_owner_pid(self):
        with self.assertRaisesRegex(ValueError, "still contains processes"):
            self.run_recovery(populated=True)
        self.assertTrue(self.lock.is_dir())
        self.assertTrue(all(state == "active" for state in self.states.values()))

    def test_refuses_foreign_cgroup_before_stopping_services(self):
        self.owner["cgroup"] = "/system.slice/other.service"
        with self.assertRaisesRegex(ValueError, "outside"):
            self.run_recovery()
        self.assertEqual(self.actions, [])
        self.assertTrue(self.lock.is_dir())

    def test_terminated_boundary_removes_only_matching_lease_and_restores_services(self):
        self.run_recovery()
        self.assertFalse(self.lock.exists())
        self.assertTrue(all(state == "active" for state in self.states.values()))
        self.assertEqual(self.actions[0], ("stop", recovery.PRODUCERS[:1]))
        self.assertEqual(self.actions[-1], ("start", recovery.PRODUCERS[:1]))

    def test_shared_shutdown_retires_interrupted_other_account_but_preserves_running_mcp(self):
        def write_lease(instance, group):
            lock = self.data / instance / ".connector-operation.lock"
            lock.mkdir(parents=True)
            (lock / "owner.json").write_text(json.dumps({
                **self.owner, "lease_id": "2" * 32, "cgroup": f"/system.slice/{group}",
            }))
            return lock

        untouched = write_lease("slot4", "xhs-mcp@slot4.service")
        stop_or_start = self.fake_systemctl

        def interrupt_shared(action, units):
            if action == "stop" and "xhs-dm-agent.service" in units:
                write_lease("slot3", "xhs-dm-agent.service")
            stop_or_start(action, units)

        self.fake_systemctl = interrupt_shared
        self.assertEqual(self.run_recovery(), ["slot2", "slot3"])
        self.assertFalse(self.lock.exists())
        self.assertFalse((self.data / "slot3" / ".connector-operation.lock").exists())
        self.assertTrue(untouched.is_dir())


if __name__ == "__main__":
    unittest.main()
