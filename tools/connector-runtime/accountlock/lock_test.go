package accountlock

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

func TestChild(t *testing.T) {
	path := os.Getenv("CONNECTOR_LOCK_TEST")
	if path == "" {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 80*time.Millisecond)
	defer cancel()
	l, err := Acquire(ctx, path)
	if os.Getenv("CONNECTOR_LOCK_CRASH") == "1" {
		if err != nil {
			os.Exit(4)
		}
		os.Exit(0)
	}
	if err == nil {
		_ = l.Release()
		os.Exit(3)
	}
	os.Exit(0)
}
func TestHTTPAbortAndCrossProcessExclusion(t *testing.T) {
	path := filepath.Join(t.TempDir(), "cookies.json")
	started := make(chan struct{})
	finish := make(chan struct{})
	closed := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		l, err := Acquire(context.Background(), path)
		if err != nil {
			panic(err)
		}
		close(started)
		<-finish
		_ = l.Release()
		close(closed)
	}))
	defer server.Close()
	ctx, cancel := context.WithCancel(context.Background())
	req, _ := http.NewRequestWithContext(ctx, "GET", server.URL, nil)
	done := make(chan struct{})
	go func() {
		resp, _ := http.DefaultClient.Do(req)
		if resp != nil {
			resp.Body.Close()
		}
		close(done)
	}()
	<-started
	cancel()
	<-done
	// Remote operation continues after HTTP abort, with exclusion across processes.
	cmd := exec.Command(os.Args[0], "-test.run=^TestChild$")
	cmd.Env = append(os.Environ(), "CONNECTOR_LOCK_TEST="+path)
	out, childErr := cmd.CombinedOutput()
	close(finish)
	<-closed
	if childErr != nil {
		t.Fatalf("helper/login entered remote owner: %v %s", childErr, out)
	}
	l, err := Acquire(context.Background(), path)
	if err != nil {
		t.Fatal(err)
	}
	l.Poison()
	_ = l.Release()
	ctx2, cancel2 := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel2()
	if _, err = Acquire(ctx2, path); err == nil {
		t.Fatal("unknown cleanup unlocked account")
	}
}
func TestCrashRetainsOwnership(t *testing.T) {
	path := filepath.Join(t.TempDir(), "cookies.json")
	crashed := exec.Command(os.Args[0], "-test.run=^TestChild$")
	crashed.Env = append(os.Environ(), "CONNECTOR_LOCK_TEST="+path, "CONNECTOR_LOCK_CRASH=1")
	if out, err := crashed.CombinedOutput(); err != nil {
		t.Fatalf("owner: %v %s", err, out)
	}
	cmd := exec.Command(os.Args[0], "-test.run=^TestChild$")
	cmd.Env = append(os.Environ(), "CONNECTOR_LOCK_TEST="+path)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("restart stole orphan ownership: %v %s", err, out)
	}
}

func TestSiblingLeaseAndCanonicalAccountDirectory(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "cookies.json")
	l, err := Acquire(context.Background(), path)
	if err != nil {
		t.Fatal(err)
	}
	l.Retain()
	if err = l.Release(); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
	defer cancel()
	if _, err = Acquire(ctx, filepath.Join(dir, "alias.json")); err == nil {
		t.Fatal("sibling operation lost ownership")
	}
	if err = l.Release(); err != nil {
		t.Fatal(err)
	}
	l, err = Acquire(context.Background(), path)
	if err != nil {
		t.Fatal(err)
	}
	_ = l.Release()
}
