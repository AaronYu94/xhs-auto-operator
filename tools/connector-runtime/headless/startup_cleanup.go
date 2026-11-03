package headless_browser

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"
)

var managedSlot = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$`)

// Dedicated, undelegated MCP units have exactly one server and one account
// lane. After an observed constructor failure, sole membership in the trusted
// kernel cgroup proves there is no Chrome or crash handler still running.
// The shared helper agents and unmanaged processes have no such proof.
func managedStartupCleanup(ctx context.Context) bool {
	slot := os.Getenv("XHS_MCP_MANAGED_SLOT")
	if runtime.GOOS != "linux" || !managedSlot.MatchString(slot) {
		return false
	}
	unit := "xhs-mcp@" + slot + ".service"
	group := managedSlotGroup(slot)
	pid := strconv.Itoa(os.Getpid())
	state, err := os.ReadFile("/proc/self/cgroup")
	if err != nil || strings.TrimSpace(string(state)) != "0::"+group {
		return false
	}
	const root = "/sys/fs/cgroup"
	if _, err := os.Stat(filepath.Join(root, "cgroup.controllers")); err != nil {
		return false
	}
	raw, err := exec.CommandContext(ctx, "/usr/bin/systemctl", "show", "--property=LoadState,ActiveState,Delegate,KillMode,MainPID,ControlGroup", "--", unit).Output()
	if err != nil || !managedStartupUnit(string(raw), group, pid) {
		return false
	}
	dir := filepath.Join(root, group)
	for ctx.Err() == nil {
		if soleCgroupMember(dir, pid) {
			return ctx.Err() == nil
		}
		select {
		case <-ctx.Done():
			return false
		case <-time.After(25 * time.Millisecond):
		}
	}
	return false
}

func managedSlotGroup(slot string) string {
	// systemd puts template instances in their template slice and escapes the
	// literal dash in the xhs-mcp service prefix.
	return `/system.slice/system-xhs\x2dmcp.slice/xhs-mcp@` + slot + ".service"
}

func managedStartupUnit(raw, group, pid string) bool {
	expected := map[string]string{
		"LoadState": "loaded", "ActiveState": "active", "Delegate": "no", "KillMode": "control-group",
		"MainPID": pid, "ControlGroup": group,
	}
	for _, line := range strings.Split(strings.TrimSpace(raw), "\n") {
		key, value, ok := strings.Cut(line, "=")
		if !ok || expected[key] != value || value == "" {
			return false
		}
		delete(expected, key)
	}
	return len(expected) == 0
}

func soleCgroupMember(dir, pid string) bool {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return false
	}
	for _, entry := range entries {
		if entry.IsDir() || entry.Type()&os.ModeSymlink != 0 {
			return false
		}
	}
	members, err := os.ReadFile(filepath.Join(dir, "cgroup.procs"))
	return err == nil && strings.TrimSpace(string(members)) == pid
}
