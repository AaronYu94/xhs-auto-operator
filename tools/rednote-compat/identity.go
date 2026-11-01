package main

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/xpzouying/xiaohongshu-mcp/xiaohongshu"
	"net/url"
	"strings"
	"time"
)

// The signed-in navigation identifies the account, including accounts with zero notes.
const identityLinkScript = `() => {
 if (!['https://www.rednote.com','https://www.xiaohongshu.com'].includes(location.origin)) return '';
 const a=[...document.querySelectorAll('a[href]')].find(a=>a.textContent.trim()==='我' && /^\/user\/profile\/[a-f0-9]{24}\/?$/.test(new URL(a.href).pathname));
 if(!a)return '';const u=new URL(a.href);return u.origin===location.origin?u.href:'';
}`
const identityBasicScript = `(expected) => {
 const current=new URL(location.href),target=new URL(expected);
 if(current.origin!==target.origin||current.pathname.replace(/\/$/,'')!==target.pathname.replace(/\/$/,''))return '';
 const u=window.__INITIAL_STATE__?.user?.userPageData;
 const d=u?.value??u?._value??u;
 if(!d?.basicInfo?.nickname)return '';
 return JSON.stringify({userBasicInfo:d.basicInfo,interactions:d.interactions??[],feeds:[]});
}`

func (s *XiaohongshuService) GetMyIdentity(ctx context.Context) (map[string]any, error) {
	ctx, cancel := context.WithTimeout(ctx, 35*time.Second)
	defer cancel()
	b := newBrowser()
	defer b.Close()
	page := b.NewPage().Context(ctx)
	defer page.Close()
	origin := xiaohongshu.SiteURL("https://www.xiaohongshu.com/explore")
	if err := page.Navigate(origin); err != nil {
		return nil, err
	}
	var link string
	for i := 0; i < 40; i++ {
		r, err := page.Eval(identityLinkScript)
		if err == nil {
			link = r.Value.String()
		}
		if link != "" {
			break
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(200 * time.Millisecond):
		}
	}
	if link == "" {
		return nil, fmt.Errorf("signed-in own-profile identity unavailable")
	}
	parsed, err := url.Parse(link)
	if err != nil {
		return nil, err
	}
	expected, _ := url.Parse(origin)
	if parsed.Scheme != "https" || parsed.Host != expected.Host {
		return nil, fmt.Errorf("identity origin mismatch")
	}
	if err := page.Navigate(link); err != nil {
		return nil, err
	}
	for i := 0; i < 60; i++ {
		r, err := page.Eval(identityBasicScript, link)
		if err == nil && r.Value.String() != "" {
			var data map[string]any
			if err := json.Unmarshal([]byte(r.Value.String()), &data); err != nil {
				return nil, err
			}
			data["userId"] = strings.TrimSuffix(parsed.Path[len("/user/profile/"):], "/")
			return data, nil
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(200 * time.Millisecond):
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
