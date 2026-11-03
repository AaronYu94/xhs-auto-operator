package headless_browser

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestStartupCleanupRequiresObservedConstructorReturn(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	started, complete, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
	go func() { <-started; cancel() }()
	_, clean, phase := observeStartup(context.Background(), ctx, func(context.Context) bool {
		t.Fatal("an abandoned launcher might still create processes")
		return true
	}, func() (*Browser, bool, string) {
		close(started)
		<-complete
		close(done)
		return nil, true, "launch"
	})
	close(complete)
	<-done
	if clean || phase != "startup-unconfirmed" {
		t.Fatalf("abandoned startup was accepted: %v %s", clean, phase)
	}

	ctx, cancel = context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	_, clean, phase = observeStartup(ctx, ctx, func(context.Context) bool { return true }, func() (*Browser, bool, string) {
		return nil, true, "launch"
	})
	if !clean || phase != "launch" {
		t.Fatalf("completed launch failure with verified cleanup was rejected: %v %s", clean, phase)
	}
}

func TestCookieParseFailureCannotBecomeAnEmptyAuthenticatedProbe(t *testing.T) {
	b, attempted, phase := startBrowser(context.Background(), WithCookies(`{"not":"a cookie jar"}`))
	if b != nil || attempted || phase != "cookies" {
		t.Fatal("invalid saved cookies reached browser launch")
	}
}

func TestIsolatedChromeStartupSurvivesStartupContext(t *testing.T) {
	chrome := os.Getenv("XHS_DM_TEST_CHROME_BIN")
	if chrome == "" {
		t.Skip("set XHS_DM_TEST_CHROME_BIN for the offline startup regression")
	}
	lifetime, end := context.WithTimeout(context.Background(), 30*time.Second)
	defer end()
	start, stop := context.WithTimeout(lifetime, 15*time.Second)
	defer stop()
	b, _, phase := OpenContext(start, lifetime, WithChromeBinPath(chrome), WithHeadless(true), WithExtraFlags(map[string]string{
		"host-resolver-rules": "MAP * ~NOTFOUND",
		"no-proxy-server":     "",
	}))
	if b == nil {
		t.Fatalf("isolated startup failed at %s", phase)
	}
	defer func() {
		if err := b.CloseContext(lifetime); err != nil {
			t.Error("isolated browser cleanup was not acknowledged")
		}
	}()
	stop()
	page, err := b.NewPageContext(lifetime)
	if err != nil {
		t.Fatal("successful startup left a canceled browser")
	}
	if err := page.Navigate("data:text/html,<h1>fixture</h1>"); err != nil {
		t.Fatal("successful startup did not leave a usable CDP connection")
	}
}

func TestManagedStartupProofRejectsAmbiguousUnitAndDescendants(t *testing.T) {
	const group, pid = `/system.slice/system-xhs\x2dmcp.slice/xhs-mcp@slot2.service`, "123"
	if managedSlotGroup("slot2") != group {
		t.Fatal("expected the actual systemd template slice")
	}
	valid := "LoadState=loaded\nActiveState=active\nDelegate=no\nKillMode=control-group\nMainPID=123\nControlGroup=" + group + "\n"
	if !managedStartupUnit(valid, group, pid) {
		t.Fatal("the exact dedicated service was rejected")
	}
	for _, raw := range []string{
		strings.Replace(valid, "Delegate=no", "Delegate=yes", 1),
		strings.Replace(valid, "KillMode=control-group", "KillMode=mixed", 1),
		strings.Replace(valid, "MainPID=123", "MainPID=456", 1),
		strings.Replace(valid, group, "/system.slice/xhs-dm-agent.service", 1),
		valid + "MainPID=123\n",
	} {
		if managedStartupUnit(raw, group, pid) {
			t.Fatal("untrusted service metadata was accepted")
		}
	}

	dir := t.TempDir()
	procs := filepath.Join(dir, "cgroup.procs")
	write := func(pids string) {
		t.Helper()
		if err := os.WriteFile(procs, []byte(pids), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("123\n")
	if !soleCgroupMember(dir, pid) {
		t.Fatal("a group containing only its owner was rejected")
	}
	write("123\n999\n")
	if soleCgroupMember(dir, pid) {
		t.Fatal("a process remnant was ignored")
	}
	write("123\n")
	if err := os.Mkdir(filepath.Join(dir, "descendant"), 0o700); err != nil {
		t.Fatal(err)
	}
	if soleCgroupMember(dir, pid) {
		t.Fatal("a descendant cgroup was ignored")
	}
}
