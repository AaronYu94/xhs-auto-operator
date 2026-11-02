package main

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/xpzouying/xiaohongshu-mcp/xiaohongshu"
	"net/url"
	"regexp"
	"time"
)

// The signed-in navigation identifies the account, including accounts with zero notes.
const identityLinkScript = `() => {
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

func identityUID(link, origin string) (string, error) {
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

func (s *XiaohongshuService) GetMyIdentity(ctx context.Context) (map[string]any, error) {
	ctx, cancel := context.WithTimeout(ctx, 35*time.Second)
	defer cancel()
	b := newBrowser()
	defer b.Close()
	page := b.NewPage().Context(ctx)
	defer page.Close()
	origin := xiaohongshu.SiteURL("https://www.xiaohongshu.com/explore")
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

// All reads come from the fresh browser page; no cookie IDs or cached profiles.
func readMyIdentity(ctx context.Context, origin string, navigate func(string) error, eval func(string, ...any) (string, error), wait func(context.Context) error) (map[string]any, error) {
	if err := navigate(origin); err != nil {
		return nil, err
	}
	var link string
	for i := 0; i < 40; i++ {
		r, err := eval(identityLinkScript)
		link = ""
		if err == nil {
			link = r
		}
		if link != "" {
			uid, err := identityUID(link, origin)
			if err != nil {
				return nil, err
			}
			raw, err := eval(identityBasicScript, link, true)
			if err == nil && raw != "" {
				return decodeIdentity(raw, uid)
			}
		}
		if err := wait(ctx); err != nil {
			return nil, err
		}
	}
	if link == "" {
		return nil, fmt.Errorf("signed-in own-profile identity unavailable")
	}
	uid, err := identityUID(link, origin)
	if err != nil {
		return nil, err
	}
	if err := navigate(link); err != nil {
		return nil, err
	}
	for i := 0; i < 60; i++ {
		r, err := eval(identityBasicScript, link, false)
		if err == nil && r != "" {
			return decodeIdentity(r, uid)
		}
		if err := wait(ctx); err != nil {
			return nil, err
		}
	}
	return nil, fmt.Errorf("account basic identity unavailable")
}

func registerIdentityTool(server *mcp.Server, app *AppServer) {
	mcp.AddTool(server, &mcp.Tool{Name: "get_my_identity", Description: "Read signed-in account identity without waiting for notes"},
		withPanicRecovery("get_my_identity", func(ctx context.Context, req *mcp.CallToolRequest, _ any) (*mcp.CallToolResult, any, error) {
			data, err := app.xiaohongshuService.GetMyIdentity(ctx)
			if err != nil {
				return nil, nil, err
			}
			raw, err := json.Marshal(data)
			if err != nil {
				return nil, nil, err
			}
			return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: string(raw)}}}, nil, nil
		}))
}
