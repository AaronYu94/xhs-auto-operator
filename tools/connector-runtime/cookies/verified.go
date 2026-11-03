package cookies

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

var verifiedUID = regexp.MustCompile(`^[a-f0-9]{24}$`)

// Binding is published with the cookie jar, never in a second transactional file.
type Binding struct {
	UID  string
	Site string
}

func loadBinding(path string) Binding {
	var f sessionFile
	raw, err := os.ReadFile(path)
	if err == nil && json.Unmarshal(raw, &f) == nil && validSite(f.Site) {
		if verifiedUID.MatchString(f.UID) {
			return Binding{UID: f.UID, Site: f.Site}
		}
		// Logout is one atomic state change and retains site policy, but no
		// authenticated UID or cookies. It cannot refresh a deleted session.
		if f.UID == "" && string(f.Cookies) == "[]" {
			return Binding{Site: f.Site}
		}
	}
	return Binding{}
}

func (c *localCookie) deleteSession() error {
	if binding := c.Binding(); binding.Site != "" {
		return c.write(nil, c.LoadSeed(), Binding{Site: binding.Site})
	}
	if err := os.Remove(c.path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

// The initial fingerprint is separate from the credentials, so staging a
// login never edits a legacy snapshot. All browser factories read it under
// the canonical account lease.
func AccountFingerprint(path string, fallback func() int) int {
	if seed := NewLoadCookie(path).LoadSeed(); seed > 0 {
		return seed
	}
	seedPath := path + ".fingerprint"
	if raw, err := os.ReadFile(seedPath); err == nil {
		if seed, err := strconv.Atoi(strings.TrimSpace(string(raw))); err == nil && seed > 0 {
			return seed
		}
	}
	seed := fallback()
	_ = writeAtomic(seedPath, []byte(strconv.Itoa(seed)), os.Rename)
	return seed
}

func validSite(site string) bool { return site == "mainland" || site == "rednote" }

// AccountSite honors the verified snapshot first; older installs can use their
// existing site opt-in until they publish a new verified snapshot.
func AccountSite(path string) string {
	if b := loadBinding(path); b.Site != "" {
		return b.Site
	}
	if raw, err := os.ReadFile(path + ".site"); err == nil && strings.TrimSpace(string(raw)) == "rednote" {
		return "rednote"
	}
	return "mainland"
}

func (c *localCookie) Binding() Binding { return loadBinding(c.path) }

func (c *localCookie) SaveVerified(data []byte, binding Binding, seeds ...int) error {
	if c.lease == nil || !c.lease.ValidFor(c.path) {
		return errors.New("verified session publication requires browser ownership")
	}
	prior := c.Binding()
	if !verifiedUID.MatchString(binding.UID) || !validSite(binding.Site) ||
		(prior.UID != "" && prior.UID != binding.UID) {
		return errors.New("session account identity mismatch")
	}
	var jar []json.RawMessage
	if json.Unmarshal(data, &jar) != nil || len(jar) == 0 {
		return errors.New("verified session cookie jar is empty or invalid")
	}
	seed := c.LoadSeed()
	if seed <= 0 && len(seeds) == 1 {
		seed = seeds[0]
	}
	return c.write(data, seed, binding)
}

// Rename is the commit point. Any interruption before it leaves the old
// snapshot intact; after it, readers see only the complete replacement.
func writeAtomic(path string, raw []byte, rename func(string, string) error) error {
	dir := filepath.Dir(path)
	f, err := os.CreateTemp(dir, ".connector-session-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(raw)
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err = rename(f.Name(), path); err != nil {
		return err
	}
	// The new file is already the committed snapshot. Best-effort directory
	// sync provides durability across power loss without misreporting rollback.
	if d, err := os.Open(dir); err == nil {
		_ = d.Sync()
		_ = d.Close()
	}
	return nil
}
