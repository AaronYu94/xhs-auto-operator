// Read-only, bounded identity-shape diagnostic. No session writes or page dumps.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"regexp"
	"time"

	"github.com/sirupsen/logrus"
	"github.com/xpzouying/xiaohongshu-mcp/browser"
	"github.com/xpzouying/xiaohongshu-mcp/configs"
	"github.com/xpzouying/xiaohongshu-mcp/cookies"
	"github.com/xpzouying/xiaohongshu-mcp/xiaohongshu"
)

const shapeScript = `(expectedOrigin, expectedUID) => {
 const origin=location.origin, allowed=['https://www.xiaohongshu.com','https://www.rednote.com'].includes(origin);
 const safePath=u=>/^\/user\/profile\/[a-f0-9]{24}\/?$/.test(u.pathname)?u.pathname:(['/','/explore','/explore/','/login'].includes(u.pathname)?u.pathname:'[other path]');
 const result={origin:allowed?origin:'[other origin]',sameOrigin:origin===expectedOrigin,path:safePath(new URL(location.href))};
 if(!allowed||origin!==expectedOrigin)return JSON.stringify(result);
 const shape=o=>({type:o===null?'null':Array.isArray(o)?'array':typeof o,keys:o&&typeof o==='object'?Object.keys(o).filter(k=>/^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/.test(k)).sort().slice(0,80):[]});
 const primitives=o=>{
  if(!o||typeof o!=='object')return {};
  const out={};
  for(const key of ['userId','user_id'])if(typeof o[key]==='string'&&/^[a-f0-9]{24}$/.test(o[key]))out[key]=o[key];
  if(typeof o.guest==='boolean')out.guest=o.guest;
  if(typeof o.nickname==='string')out.nickname=o.nickname.slice(0,80);
  return out;
 };
 const candidates=o=>({plain:{shape:shape(o),identity:primitives(o)},value:{shape:shape(o?.value),identity:primitives(o?.value)},_value:{shape:shape(o?._value),identity:primitives(o?._value)}});
 const initial=window.__INITIAL_STATE__,u=initial?.user;
 result.initial=shape(initial);result.user=shape(u);result.userInfo=candidates(u?.userInfo);result.userPageData=candidates(u?.userPageData);
 result.basicInfo={plain:candidates(u?.userPageData?.basicInfo),value:candidates(u?.userPageData?.value?.basicInfo),_value:candidates(u?.userPageData?._value?.basicInfo)};
 const ownLinks=selector=>[...document.querySelectorAll(selector)].filter(a=>a.textContent.trim()==='我').map(a=>{try{const url=new URL(a.href);return {sameOrigin:url.origin===origin,path:safePath(url),matchesExpectedUID:url.pathname.replace(/\/$/,'')==='/user/profile/'+expectedUID};}catch{return {invalidURL:true}}});
 result.sidebarCount=document.querySelectorAll('.main-container .user').length;
 result.channelCount=document.querySelectorAll('.main-container .user .link-wrapper .channel').length;
 result.sidebarLinks=ownLinks('.main-container .user a[href]');
 result.allOwnLabelCount=[...document.querySelectorAll('a[href]')].filter(a=>a.textContent.trim()==='我').length;
 return JSON.stringify(result);
}`

// Never returns query strings or arbitrary URLs. Only the independently supplied
// own UID on this authenticated sidebar can authorize profile navigation.
const ownPathScript = `(origin,uid) => {
 if(location.origin!==origin)return '';
 const links=[...document.querySelectorAll('.main-container .user a[href]')].filter(a=>a.textContent.trim()==='我').map(a=>new URL(a.href));
 if(links.length!==1||links[0].origin!==origin||links[0].pathname.replace(/\/$/,'')!=='/user/profile/'+uid)return '';
 return '/user/profile/'+uid;
}`

func emitError(code string) { fmt.Printf("{\"diagnosticError\":%q}\n", code) }

func main() {
	logrus.SetOutput(io.Discard)
	log.SetOutput(io.Discard)
	defer func() {
		if recover() != nil {
			emitError("browser_operation_panicked")
		}
	}()
	uid := flag.String("expected-uid", "", "independently verified selected own 24-character platform UID")
	flag.Parse()
	if !regexp.MustCompile(`^[a-f0-9]{24}$`).MatchString(*uid) {
		emitError("expected_uid_required")
		return
	}
	if os.Getenv("COOKIES_PATH") == "" {
		emitError("explicit_cookie_path_required")
		return
	}
	store := cookies.NewLoadCookie(cookies.GetCookiesFilePath())
	if raw, err := store.LoadCookies(); err != nil || len(raw) == 0 {
		emitError("session_unavailable")
		return
	}
	// Reuse existing seed. Deliberately do not ResolveFingerprintSeed: that could
	// create/write a seed. Refuse if the existing session has no fixed seed.
	seed := configs.FingerprintSeedFromEnv()
	if seed <= 0 {
		seed = store.LoadSeed()
	}
	if seed <= 0 {
		emitError("existing_fingerprint_seed_required")
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	b := browser.NewBrowser(true, browser.WithFingerprintSeed(seed), browser.WithProxy(configs.ProxyFromEnv()))
	defer b.Close()
	page := b.NewPage().Context(ctx)
	defer page.Close()
	origin := "https://www.xiaohongshu.com"
	if xiaohongshu.RednoteEnabled() {
		origin = "https://www.rednote.com"
	}
	target := xiaohongshu.SiteURL("https://www.xiaohongshu.com/explore")
	if err := page.Navigate(target); err != nil {
		emitError("explore_navigation_failed")
		return
	}
	snapshot := func(stage string, delay time.Duration) bool {
		select {
		case <-ctx.Done():
			emitError("deadline")
			return false
		case <-time.After(delay):
		}
		r, err := page.Eval(shapeScript, origin, *uid)
		if err != nil {
			emitError(stage + "_evaluation_failed")
			return true
		}
		raw := r.Value.String()
		// Only the bounded allowlisted JS projection is emitted, never raw state.
		var safe json.RawMessage
		if json.Unmarshal([]byte(raw), &safe) != nil {
			emitError(stage + "_invalid_projection")
			return false
		}
		fmt.Printf("{\"stage\":%q,\"snapshot\":%s}\n", stage, safe)
		return true
	}
	if !snapshot("explore_2s", 2*time.Second) || !snapshot("explore_8s", 6*time.Second) {
		return
	}
	r, err := page.Eval(ownPathScript, origin, *uid)
	if err != nil || r.Value.String() != "/user/profile/"+*uid {
		emitError("verified_own_sidebar_unavailable")
		return
	}
	if err := page.Navigate(origin + r.Value.String()); err != nil {
		emitError("own_profile_navigation_failed")
		return
	}
	if !snapshot("profile_2s", 2*time.Second) {
		return
	}
	snapshot("profile_8s", 6*time.Second)
}
