package sessionidentity

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/go-rod/rod"
	"net/url"
	"regexp"
	"strings"
	"time"
)

// The signed-in navigation identifies the account, including accounts with zero notes.
const LinkScript = `() => {
 if (!['https://www.rednote.com','https://www.xiaohongshu.com'].includes(location.origin)) return '';
 const links=[...document.querySelectorAll('.main-container .user a[href]')].filter(a=>a.textContent.trim()==='我').map(a=>new URL(a.href));
 if(!links.length||links.some(u=>u.origin!==location.origin||!/^\/user\/profile\/[a-f0-9]{24}\/?$/.test(u.pathname)||u.pathname.replace(/\/$/,'')!==links[0].pathname.replace(/\/$/,'')))return '';
 return links[0].href;
}`
const identityBasicScript = `(expected, currentUserOnly = false) => {
 const current=new URL(location.href),target=new URL(expected);
 const match=target.pathname.match(/^\/user\/profile\/([a-f0-9]{24})\/?$/);
 if(!['https://www.rednote.com','https://www.xiaohongshu.com'].includes(target.origin)||current.origin!==target.origin||!match)return '';
 const own=[...document.querySelectorAll('.main-container .user a[href]')].filter(a=>a.textContent.trim()==='我').map(a=>new URL(a.href));
 // Responsive layouts can render the same own identity more than once.
 if(!own.length||own.some(u=>u.origin!==target.origin||u.pathname.replace(/\/$/,'')!==target.pathname.replace(/\/$/,'')))return '';
 const unwrap=o=>o?.value!==undefined?o.value:o?._value!==undefined?o._value:o;
 const user=window.__INITIAL_STATE__?.user, info=unwrap(user?.userInfo);
 const invalid=()=>JSON.stringify({identityError:'authenticated current-user identity mismatch'});
 if(info?.guest)return invalid();
 const ids=[info?.userId,info?.user_id].filter(id=>id!==undefined&&id!==null&&id!=='');
 if(ids.some(id=>id!==match[1]))return invalid();
 if(currentUserOnly){
  if(!['/','/explore','/explore/'].includes(current.pathname)||!ids.length||typeof info?.nickname!=='string'||!info.nickname.trim())return '';
  const basic={nickname:info.nickname};
  for(const key of ['imageb','images','redId','desc','gender','ipLocation'])if(info[key]!==undefined)basic[key]=info[key];
  return JSON.stringify({userId:match[1],userBasicInfo:basic,interactions:[],feeds:[]});
 }
 if(current.pathname.replace(/\/$/,'')!==target.pathname.replace(/\/$/,''))return '';
 const d=unwrap(user?.userPageData);
 if(typeof d?.basicInfo?.nickname!=='string'||!d.basicInfo.nickname.trim())return '';
 if([d.basicInfo.userId,d.basicInfo.user_id].some(id=>id!==undefined&&id!==null&&id!==''&&id!==match[1]))return invalid();
 return JSON.stringify({userId:match[1],userBasicInfo:d.basicInfo,interactions:d.interactions??[],feeds:[]});
}`

var identityPath = regexp.MustCompile(`^/user/profile/([a-f0-9]{24})/?$`)

// Failure-only projection: never return URLs, UIDs, page state or error text.
const identityFailureScript = `() => {
 const allowed=['https://www.rednote.com','https://www.xiaohongshu.com'].includes(location.origin);
 const own=[...document.querySelectorAll('.main-container .user a[href]')].filter(a=>a.textContent.trim()==='我');
 const ids=new Set();let foreign=0,invalid=0;
 for(const a of own.slice(0,100)){try{const u=new URL(a.href),m=u.pathname.match(/^\/user\/profile\/([a-f0-9]{24})\/?$/);if(u.origin!==location.origin)foreign++;else if(m)ids.add(m[1]);else invalid++;}catch{invalid++;}}
 const routeWords=['explore','user','profile','login','website-login','captcha','verify','verification','security','challenge','error','errors','not-found','404','403','500','blocked','access','auth','account','passport'];
 const routeShape='/'+location.pathname.split('/').filter(Boolean).slice(0,8).map(s=>routeWords.includes(s)?s:'[redacted]').join('/');
 // These selectors are shared with the visible login helper and upstream page-access checks.
 const visible=selector=>[...document.querySelectorAll(selector)].some(el=>el.getClientRects().length>0);
 return JSON.stringify({readyState:document.readyState,origin:allowed?location.origin:'other',pathKind:['/','/explore','/explore/'].includes(location.pathname)?'explore':/^\/user\/profile\/[a-f0-9]{24}\/?$/.test(location.pathname)?'profile':'other',routeShape,loginVisible:visible('.login-container'),challengeVisible:visible('.captcha-modal-content'),errorVisible:visible('.access-wrapper, .error-wrapper, .not-found-wrapper, .blocked-wrapper'),ownLinks:Math.min(own.length,100),uniqueOwnUIDs:ids.size,foreignLinks:foreign,invalidLinks:invalid});
}`

type identityFailureSnapshot struct {
	ReadyState       string `json:"readyState"`
	Origin           string `json:"origin"`
	PathKind         string `json:"pathKind"`
	OwnLinks         int    `json:"ownLinks"`
	UniqueOwnUIDs    int    `json:"uniqueOwnUIDs"`
	ForeignLinks     int    `json:"foreignLinks"`
	InvalidLinks     int    `json:"invalidLinks"`
	RouteShape       string `json:"routeShape"`
	LoginVisible     bool   `json:"loginVisible"`
	ChallengeVisible bool   `json:"challengeVisible"`
	ErrorVisible     bool   `json:"errorVisible"`
}

func identityRouteShape(path string) string {
	parts := strings.FieldsFunc(path, func(r rune) bool { return r == '/' })
	if len(parts) > 8 {
		parts = parts[:8]
	}
	for i, part := range parts {
		switch part {
		case "explore", "user", "profile", "login", "website-login", "captcha", "verify", "verification", "security", "challenge", "error", "errors", "not-found", "404", "403", "500", "blocked", "access", "auth", "account", "passport":
		default:
			parts[i] = "[redacted]"
		}
	}
	return "/" + strings.Join(parts, "/")
}

func identityErrorCategory(err error) string {
	if errors.Is(err, context.DeadlineExceeded) {
		return "deadline"
	}
	if errors.Is(err, context.Canceled) {
		return "canceled"
	}
	var js *rod.EvalError
	if errors.As(err, &js) {
		return "javascript"
	}
	return "transport"
}

func identityUnavailable(reason string, counts map[string]int, eval func(string, ...any) (string, error), origins ...string) error {
	diagnostic := struct {
		Counts        map[string]int           `json:"counts"`
		Snapshot      *identityFailureSnapshot `json:"snapshot,omitempty"`
		SnapshotError string                   `json:"snapshotError,omitempty"`
	}{Counts: counts}
	raw, err := eval(identityFailureScript)
	if err != nil {
		diagnostic.SnapshotError = identityErrorCategory(err)
	} else {
		var snapshot identityFailureSnapshot
		if json.Unmarshal([]byte(raw), &snapshot) != nil {
			diagnostic.SnapshotError = "invalid_projection"
		} else {
			// Constrain even the failure projection before putting it in an MCP error.
			if snapshot.ReadyState != "loading" && snapshot.ReadyState != "interactive" && snapshot.ReadyState != "complete" {
				snapshot.ReadyState = "unknown"
			}
			if snapshot.Origin != "https://www.xiaohongshu.com" && snapshot.Origin != "https://www.rednote.com" {
				snapshot.Origin = "other"
			}
			if snapshot.PathKind != "explore" && snapshot.PathKind != "profile" {
				snapshot.PathKind = "other"
			}
			snapshot.RouteShape = identityRouteShape(snapshot.RouteShape)
			for _, n := range []*int{&snapshot.OwnLinks, &snapshot.UniqueOwnUIDs, &snapshot.ForeignLinks, &snapshot.InvalidLinks} {
				if *n < 0 {
					*n = 0
				}
				if *n > 100 {
					*n = 100
				}
			}
			diagnostic.Snapshot = &snapshot
		}
	}
	data, _ := json.Marshal(diagnostic)
	state := Unknown
	if diagnostic.Snapshot != nil && len(origins) == 1 {
		u, e := url.Parse(origins[0])
		if e == nil {
			state = classify(*diagnostic.Snapshot, u.Scheme+"://"+u.Host)
		}
	}
	return &EvidenceError{State: state, detail: fmt.Sprintf("%s (diagnostic=%s)", reason, data)}
}

func UID(link, origin string) (string, error) {
	parsed, err := url.Parse(link)
	if err != nil {
		return "", fmt.Errorf("invalid own-profile identity")
	}
	expected, err := url.Parse(origin)
	if err != nil || parsed.User != nil || parsed.Scheme != "https" || parsed.Host != expected.Host ||
		(expected.Host != "www.xiaohongshu.com" && expected.Host != "www.rednote.com") || expected.Scheme != "https" {
		return "", fmt.Errorf("identity origin mismatch")
	}
	match := identityPath.FindStringSubmatch(parsed.Path)
	if match == nil {
		return "", fmt.Errorf("invalid own-profile identity path")
	}
	return match[1], nil
}

func decodeIdentity(raw, uid string) (map[string]any, error) {
	var data map[string]any
	if err := json.Unmarshal([]byte(raw), &data); err != nil {
		return nil, err
	}
	if data["identityError"] != nil || data["userId"] != uid {
		return nil, fmt.Errorf("authenticated current-user identity mismatch")
	}
	return data, nil
}

// All reads come from the fresh browser page; no cookie IDs or cached profiles.
func readMyIdentity(ctx context.Context, origin string, navigate func(string) error, eval func(string, ...any) (string, error), wait func(context.Context) error) (map[string]any, error) {
	if err := navigate(origin); err != nil {
		return nil, err
	}
	var link string
	counts := map[string]int{}
	read := func(kind, script string, args ...any) (string, error) {
		r, err := eval(script, args...)
		counts[kind+"_reads"]++
		if err != nil {
			counts[kind+"_"+identityErrorCategory(err)]++
		} else if r == "" {
			counts[kind+"_empty"]++
		} else {
			counts[kind+"_present"]++
		}
		return r, err
	}
	for i := 0; i < 40; i++ {
		r, err := read("link", LinkScript)
		link = ""
		if err == nil {
			link = r
		}
		if link != "" {
			uid, err := UID(link, origin)
			if err != nil {
				return nil, err
			}
			raw, err := read("current", identityBasicScript, link, true)
			if err == nil && raw != "" {
				return decodeIdentity(raw, uid)
			}
		}
		if err := wait(ctx); err != nil {
			return nil, err
		}
	}
	if link == "" {
		return nil, identityUnavailable("signed-in own-profile identity unavailable", counts, eval, origin)
	}
	uid, err := UID(link, origin)
	if err != nil {
		return nil, err
	}
	if err := navigate(link); err != nil {
		return nil, err
	}
	for i := 0; i < 60; i++ {
		r, err := read("profile", identityBasicScript, link, false)
		if err == nil && r != "" {
			return decodeIdentity(r, uid)
		}
		if err := wait(ctx); err != nil {
			return nil, err
		}
	}
	return nil, identityUnavailable("account basic identity unavailable", counts, eval, origin)
}

// Read obtains evidence from a fresh navigation to the exact configured origin.
func Read(ctx context.Context, page *rod.Page, origin string) (map[string]any, error) {
	page = page.Context(ctx)
	return readMyIdentity(ctx, origin, page.Navigate, func(script string, args ...any) (string, error) {
		r, err := page.Eval(script, args...)
		if err != nil {
			return "", err
		}
		return r.Value.String(), nil
	}, func(ctx context.Context) error {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(200 * time.Millisecond):
			return nil
		}
	})
}

type State string

const (
	Unknown   State = "unknown"
	LoggedOut State = "logged_out"
	Challenge State = "challenge"
)

type EvidenceError struct {
	State  State
	detail string
}

func (e *EvidenceError) Error() string { return e.detail }
func FailureState(err error) State {
	var evidence *EvidenceError
	if errors.As(err, &evidence) {
		return evidence.State
	}
	return Unknown
}

func classify(s identityFailureSnapshot, expected string) State {
	if s.Origin != expected || s.ReadyState != "complete" || s.ErrorVisible {
		return Unknown
	}
	if s.ChallengeVisible && !s.LoginVisible && s.OwnLinks == 0 {
		return Challenge
	}
	if s.OwnLinks == 0 && s.UniqueOwnUIDs == 0 && s.ForeignLinks == 0 && s.InvalidLinks == 0 &&
		(s.PathKind == "explore" && (s.RouteShape == "/" || s.RouteShape == "/explore") || s.RouteShape == "/login" || s.RouteShape == "/website-login") && s.LoginVisible && !s.ChallengeVisible {
		return LoggedOut
	}
	return Unknown
}
