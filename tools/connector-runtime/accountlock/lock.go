// Package accountlock owns the account operation until all browsers have closed.
// A durable directory intentionally survives SIGKILL/crash: an orphan browser
// must be terminated and verified by an operator before clearing a stale lock.
package accountlock

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const Wait = 5 * time.Second

type Lease struct {
	mu       sync.Mutex
	path     string
	token    string
	refs     int
	poisoned bool
}

func lockPath(session string) (string, error) {
	abs, err := filepath.Abs(session)
	if err != nil {
		return "", err
	}
	if err = os.MkdirAll(filepath.Dir(abs), 0700); err != nil {
		return "", err
	}
	dir, err := filepath.EvalSymlinks(filepath.Dir(abs))
	if err != nil {
		return "", err
	}
	// Alias session filenames in one account directory intentionally share a lock.
	return filepath.Join(dir, ".connector-operation.lock"), nil
}
func Acquire(ctx context.Context, session string) (*Lease, error) {
	path, err := lockPath(session)
	if err != nil {
		return nil, err
	}
	timer := time.NewTicker(20 * time.Millisecond)
	defer timer.Stop()
	for {
		if err = ctx.Err(); err != nil {
			return nil, err
		}
		err = os.Mkdir(path, 0700)
		if err == nil {
			nonce := make([]byte, 16)
			if _, err = rand.Read(nonce); err != nil {
				return nil, err
			}
			token := hex.EncodeToString(nonce)
			host, _ := os.Hostname()
			raw, _ := json.Marshal(ownerMetadata(token, host))
			f, e := os.OpenFile(filepath.Join(path, "owner.json"), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
			if e != nil {
				return nil, e
			}
			_, e = f.Write(raw)
			if e == nil {
				e = f.Sync()
			}
			ce := f.Close()
			if e != nil {
				return nil, e
			}
			if ce != nil {
				return nil, ce
			}
			return &Lease{path: path, token: token, refs: 1}, nil
		}
		if !errors.Is(err, os.ErrExist) {
			return nil, err
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-timer.C:
		}
	}
}

func ownerMetadata(token, host string) map[string]any {
	owner := map[string]any{"version": 2, "lease_id": token, "pid": os.Getpid(), "host": host, "acquired_at": time.Now().UTC().Format(time.RFC3339Nano)}
	// Only the unified Linux cgroup and boot identity can be used by the
	// managed-service recovery command. Other environments remain fail closed.
	boot, bootErr := os.ReadFile("/proc/sys/kernel/random/boot_id")
	groups, groupsErr := os.ReadFile("/proc/self/cgroup")
	if bootErr == nil && groupsErr == nil {
		for _, line := range strings.Split(string(groups), "\n") {
			if group, ok := strings.CutPrefix(line, "0::"); ok && strings.HasPrefix(group, "/") {
				owner["boot_id"] = strings.TrimSpace(string(boot))
				owner["cgroup"] = group
				break
			}
		}
	}
	return owner
}
func (l *Lease) ValidFor(session string) bool {
	if l == nil {
		return false
	}
	path, err := lockPath(session)
	l.mu.Lock()
	defer l.mu.Unlock()
	return err == nil && path == l.path && l.refs > 0 && !l.poisoned
}
func (l *Lease) Retain() {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.refs < 1 || l.poisoned {
		panic("account operation no longer owned")
	}
	l.refs++
}
func (l *Lease) Poison() { l.mu.Lock(); defer l.mu.Unlock(); l.poisoned = true }

// Release is called only after acknowledged browser close and launcher cleanup.
func (l *Lease) Release() error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.refs < 1 {
		return errors.New("account operation already released")
	}
	l.refs--
	if l.poisoned {
		return errors.New("browser cleanup unknown; account operation remains held")
	}
	if l.refs == 0 {
		var owner struct {
			LeaseID string `json:"lease_id"`
		}
		raw, err := os.ReadFile(filepath.Join(l.path, "owner.json"))
		if err != nil {
			return err
		}
		if json.Unmarshal(raw, &owner) != nil || owner.LeaseID != l.token {
			return errors.New("account operation owner changed; refusing cleanup")
		}
		if err := os.Remove(filepath.Join(l.path, "owner.json")); err != nil {
			return err
		}
		return os.Remove(l.path)
	}
	return nil
}
