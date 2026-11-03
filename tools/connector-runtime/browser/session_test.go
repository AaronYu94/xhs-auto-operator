package browser

import (
	"context"
	"errors"
	"testing"

	"github.com/go-rod/rod/lib/proto"
	"github.com/xpzouying/xiaohongshu-mcp/cookies"
)

func TestCandidatePublicationAndVerifiedRotation(t *testing.T) {
	own := "111111111111111111111111"
	other := "222222222222222222222222"
	prior := cookies.Binding{UID: own, Site: "mainland"}
	for _, tc := range []struct {
		name, expected, actual string
		verifyErr              error
		cancel, wantSave       bool
	}{
		{"ordinary verified cookie rotation", own, own, nil, false, true},
		{"wrong candidate", own, other, nil, false, false},
		{"wrong requested owner", other, other, nil, false, false},
		{"logout or transient verification failure", own, "", errors.New("no current identity"), false, false},
		{"cancel after verification", own, own, nil, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			persisted := "old"
			err := checkedCandidate(ctx, prior, tc.expected, "mainland", func() (string, []byte, error) {
				if tc.cancel {
					cancel()
				}
				return tc.actual, []byte("candidate"), tc.verifyErr
			}, func(raw []byte, b cookies.Binding) error {
				if b != prior {
					t.Fatal("candidate changed binding")
				}
				persisted = string(raw)
				return nil
			})
			if (err == nil) != tc.wantSave || (persisted == "candidate") != tc.wantSave {
				t.Fatalf("publication verdict: %v", err)
			}
		})
	}
}

func TestCookieSnapshotFiltersOtherOrigins(t *testing.T) {
	jar := []*proto.NetworkCookie{
		{Domain: ".xiaohongshu.com", Name: "a"},
		{Domain: "edith.xiaohongshu.com", Name: "b"},
		{Domain: ".rednote.com", Name: "c"},
		{Domain: "xiaohongshu.com.invalid", Name: "d"},
	}
	got, err := encodeJar(jar, "mainland")
	if err != nil {
		t.Fatal(err)
	}
	want, err := encodeJar(jar[:2], "mainland")
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != string(want) {
		t.Fatal("foreign cookies included in snapshot")
	}
}
