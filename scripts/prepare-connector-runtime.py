#!/usr/bin/env python3
"""Apply checked, reviewable account-ownership overlay to a disposable upstream copy."""
import json, pathlib, shutil, subprocess, sys
root = pathlib.Path(__file__).resolve().parent.parent
src = pathlib.Path(sys.argv[1]).resolve()
def edit(path, old, new, count=1):
    p = src / path
    text = p.read_text()
    if text.count(old) != count:
        raise SystemExit(f'Unsupported upstream {path}: expected {count} patch anchors')
    p.write_text(text.replace(old, new))
# Keep upstream launch/fingerprint behavior while adding context-aware CDP
# methods. Go downloads and verifies the exact dependency pinned by go.sum.
headless_module = "github.com/xpzouying/headless_browser"
headless_version = "v0.4.0"
if not any(
    line.strip() == f"{headless_module} {headless_version}" for line in (src/'go.mod').read_text().splitlines()
):
    raise SystemExit('Unsupported headless_browser version')
dependency = json.loads(subprocess.check_output(['go','mod','download','-json',f'{headless_module}@{headless_version}'],cwd=src))
if f"{headless_module} {headless_version} {dependency['Sum']}" not in (src/'go.sum').read_text().splitlines():
    raise SystemExit('headless_browser checksum does not match the pinned source')
headless = src/'browser/headless'
shutil.copytree(root/'tools/connector-runtime/headless',headless)
for filename in ('headless_browser.go','LICENSE'):
    shutil.copyfile(pathlib.Path(dependency['Dir'])/filename,headless/filename)

# The pinned factory panics before its caller can install a Close defer.
# Track whether we crossed the launch boundary, and bound launch and CDP setup.
edit('browser/headless/headless_browser.go', '"encoding/json"', '"encoding/json"\n "context"')
edit('browser/headless/headless_browser.go', 'func New(options ...Option) *Browser {', '''func startBrowser(ctx context.Context, options ...Option) (out *Browser, attempted bool, phase string) {
 phase = "configure"
 defer func(){ if recover()!=nil { out=nil } }()
 if ctx.Err()!=nil { return nil,false,"deadline" }''')
edit('browser/headless/headless_browser.go', 'l := launcher.New().', 'l := launcher.New().Context(ctx).')
edit('browser/headless/headless_browser.go', '''url := l.MustLaunch()

	browser := rod.New().
		ControlURL(url).
		Trace(cfg.Trace).
		MustConnect()''', '''var loaded []*proto.NetworkCookie
 if cfg.Cookies!="" {
   if json.Unmarshal([]byte(cfg.Cookies),&loaded)!=nil || loaded==nil {return nil,false,"cookies"}
   for _, c:=range loaded {if c==nil {return nil,false,"cookies"}}
 }
 if ctx.Err()!=nil { return nil,false,"deadline" }
 // Once Launch was entered, only a containment proof may authorize release.
 attempted,phase=true,"launch"
 url,err:=l.Launch()
 if err!=nil {return nil,true,"launch"}
 defer func(){
   if out==nil || ctx.Err()!=nil { l.Kill() }
 }()
 phase="connect"
 // Preserve Rod's event context for the life of a successful browser while
 // ensuring canceled startup cannot leave a Connect waiting indefinitely.
 browserCtx,stopBrowser:=context.WithCancel(context.Background())
 stopStartup:=context.AfterFunc(ctx,stopBrowser)
 defer func(){ if !stopStartup() || out==nil {stopBrowser()} }()
 browser:=rod.New().ControlURL(url).Trace(cfg.Trace).Context(browserCtx)
 if err=browser.Connect();err!=nil {return nil,true,"connect"}
 phase="cookies"''')
edit('browser/headless/headless_browser.go', '''if cfg.Cookies != "" {
		var cookies []*proto.NetworkCookie
		if err := json.Unmarshal([]byte(cfg.Cookies), &cookies); err != nil {
			logrus.Warnf("failed to unmarshal cookies: %v", err)
		} else {
			browser.MustSetCookies(cookies...)
		}
	}''', 'if loaded!=nil {browser.Context(ctx).MustSetCookies(loaded...)}')
edit('browser/headless/headless_browser.go', 'buildUAOverride(browser, cfg.Language)', 'buildUAOverride(browser.Context(ctx), cfg.Language)')
edit('browser/headless/headless_browser.go', '\n\treturn b\n}', '\n if ctx.Err()!=nil {return nil,true,"deadline"}\n return b,true,""\n}')

shutil.copytree(root/'tools/connector-runtime/accountlock',src/'accountlock',dirs_exist_ok=True)
shutil.copy(root/'tools/connector-runtime/browser/owned.go',src/'browser/owned.go')
for item in (root/'tools/connector-runtime/cookies').glob('*.go'):
    shutil.copy(item, src/'cookies'/item.name)
for item in (root/'tools/connector-runtime/browser').glob('session*.go'):
    shutil.copy(item, src/'browser'/item.name)
edit('browser/browser.go','func NewBrowser(headless bool, options ...Option) *headless_browser.Browser {', '''func NewBrowser(headless bool, options ...Option) *Browser {
 // On an unprovisioned workstation downloading the pinned browser can
 // outlive a helper watchdog. Do it before creating an account lease.
 binPath,err:=EnsureBrowser()
 if err!=nil {panic("connector browser binary unavailable")}
 return newOwnedBrowser(headless, acquireOperation(), binPath, options...)
}
func newOwnedBrowser(headless bool, lease *accountlock.Lease, binPath string, options ...Option) *Browser {
 opening := false
 defer func(){if !opening {if err:=lease.Release();err!=nil{panic(err)}}}()
''')
edit('browser/browser.go','binPath, err := EnsureBrowser()\n\tif err != nil {\n\t\tpanic(fmt.Sprintf("内置浏览器不可用，拒绝启动: %v", err))\n\t}', '')
edit('browser/browser.go','"fmt"','"errors"\n "io/fs"')
edit('browser/browser.go','"errors"','"errors"\n "github.com/xpzouying/xiaohongshu-mcp/accountlock"')
edit('browser/browser.go','"github.com/xpzouying/headless_browser"','"github.com/xpzouying/xiaohongshu-mcp/browser/headless"')
edit('browser/browser.go','cookies.NewLoadCookie(cookiePath)','cookies.NewLoadCookie(cookiePath, lease)')
edit('browser/browser.go','return headless_browser.New(opts...)','opening=true\n return openOwned(opts, lease, cookieLoader, cfg, binPath)')
edit('browser/browser.go','proxy string\n}', 'proxy string\n skipRefresh bool\n mainlandOnly bool\n candidateSeed bool\n transientJar []byte\n startupContext context.Context\n cleanupContext context.Context\n}')
edit('browser/browser.go','\n\t// 只用内置浏览器', '''
 if cfg.mainlandOnly && cookies.AccountSite(cookies.GetCookiesFilePath())!="mainland" {
  panic("Rednote session supports own-profile reads only")
 }
 if cfg.candidateSeed {cfg.fingerprintSeed=cookies.AccountFingerprint(cookies.GetCookiesFilePath(),configs.NewCandidateSeed)}
\t// 只用内置浏览器''')
edit('browser/browser.go','"errors"', '"errors"\n "context"\n "github.com/xpzouying/xiaohongshu-mcp/configs"')
with (src/'configs/seed.go').open('a') as f:
    f.write('''
// NewCandidateSeed is used by the account browser before verified publication.
func NewCandidateSeed() int { return newSeed() }
''')
edit('browser/browser.go','if data, err := cookieLoader.LoadCookies(); err == nil {','if len(cfg.transientJar)>0 { opts=append(opts,headless_browser.WithCookies(string(cfg.transientJar))) } else if data, err := cookieLoader.LoadCookies(); err == nil {')
edit('browser/browser.go','} else {\n\t\tlogrus.Warnf("failed to load cookies: %v", err)\n\t}', '} else if !errors.Is(err, fs.ErrNotExist) {panic("connector session cookie-load: unavailable")}')
edit('xiaohongshu/site.go','b, err := os.ReadFile(cookies.GetCookiesFilePath() + ".site")\n\treturn err == nil && strings.TrimSpace(string(b)) == "rednote"', 'return cookies.AccountSite(cookies.GetCookiesFilePath()) == "rednote"')
edit('xiaohongshu/site.go','\t"os"\n','')
# Session writes during login carry the precise owner capability. Other writes
# (including seed initialization and deletion) acquire the same bounded lock.
edit('cookies/cookies.go','"encoding/json"','"encoding/json"\n "context"\n "github.com/xpzouying/xiaohongshu-mcp/accountlock"')
edit('cookies/cookies.go','path string\n}', 'path string\n lease *accountlock.Lease\n}')
edit('cookies/cookies.go','func NewLoadCookie(path string) Cookier {','func NewLoadCookie(path string, leases ...*accountlock.Lease) Cookier {')
edit('cookies/cookies.go','return &localCookie{\n\t\tpath: path,\n\t}', 'c := &localCookie{path:path}\n if len(leases)>0 {c.lease=leases[0]}\n return c')
edit('cookies/cookies.go','Version int', 'UID string `json:"verified_uid,omitempty"`\n Site string `json:"verified_site,omitempty"`\n Version int')
edit('cookies/cookies.go','type Cookier interface {','type Cookier interface {\n Binding() Binding\n SaveVerified([]byte, Binding, ...int) error')
edit('cookies/cookies.go','return c.write(data, c.LoadSeed())','if c.Binding().Site != "" {return errors.New("managed session requires verified publication")};return c.write(data, c.LoadSeed(), Binding{})')
edit('cookies/cookies.go','return c.write(cks, seed)','return c.write(cks, seed, c.Binding())')
edit('cookies/cookies.go','write(cks []byte, seed int)', 'write(cks []byte, seed int, binding Binding)')
edit('cookies/cookies.go','Version: 2,','Version: 2, UID: binding.UID, Site: binding.Site,')
edit('cookies/cookies.go','return os.WriteFile(c.path, data, 0644)','return writeAtomic(c.path, data, os.Rename)')
edit('cookies/cookies.go','if _, err := os.Stat(c.path); os.IsNotExist(err) {\n\t\t// 文件不存在，返回 nil（认为已经删除）\n\t\treturn nil\n\t}\n\treturn os.Remove(c.path)','return c.deleteSession()')
for signature in ['func (c *localCookie) SaveCookies(data []byte) error {','func (c *localCookie) SaveSeed(seed int) error {','func (c *localCookie) DeleteCookies() error {']:
    edit('cookies/cookies.go',signature,signature+'\n release,err:=c.acquireWrite();if err!=nil{return err};defer release()')
with (src/'cookies/cookies.go').open('a') as f:
    f.write('''
func (c *localCookie) acquireWrite() (func(),error) {
 if c.lease != nil && c.lease.ValidFor(c.path) {return func(){},nil}
 ctx,cancel:=context.WithTimeout(context.Background(),accountlock.Wait);defer cancel()
 lease,err:=accountlock.Acquire(ctx,c.path);if err!=nil{return nil,err}
 return func(){if err:=lease.Release();err!=nil{panic(err)}},nil
}
''')
edit('service.go','"github.com/xpzouying/headless_browser"','')
edit('service.go','func newBrowser() *headless_browser.Browser {','''func newBrowser() *browser.Browser { return openServiceBrowser(browser.MainlandOnly()) }
func openServiceBrowser(options ...browser.Option) *browser.Browser {''')
edit('service.go','return browser.NewBrowser(configs.IsHeadless(),\n\t\tbrowser.WithFingerprintSeed(configs.FingerprintSeed()),\n\t\tbrowser.WithProxy(configs.Proxy()),\n\t)', '''return browser.NewBrowser(configs.IsHeadless(),append(options,
 browser.WithAccountFingerprint(),browser.WithProxy(configs.Proxy()))...)''')
edit('service.go','func withBrowserPage(fn func(*rod.Page) error) error {\n\tb := newBrowser()', 'func withBrowserPage(fn func(*rod.Page) error) error {\n b := openServiceBrowser()')
edit('identity.go','ctx, cancel := context.WithTimeout(ctx, 35*time.Second)\n\tdefer cancel()\n\tb := newBrowser()\n\tdefer b.Close()', '''b := openServiceBrowser(browser.WithStartupContext(ctx))
 defer b.Close()
 ctx,cancel:=context.WithTimeout(ctx,browser.SessionEvidenceBudget)
 defer cancel()''')
edit('identity.go','"github.com/xpzouying/xiaohongshu-mcp/xiaohongshu"', '"github.com/xpzouying/xiaohongshu-mcp/xiaohongshu"\n "github.com/xpzouying/xiaohongshu-mcp/browser"')
edit('identity.go','\n\t"time"','')
edit('identity.go','page := b.NewPage()\n\tdefer page.Close()\n\treturn sessionidentity.Read(ctx, page, xiaohongshu.SiteURL("https://www.xiaohongshu.com/explore"))', 'return b.ReadIdentity(ctx, expectedUID, cookies.AccountSite(cookies.GetCookiesFilePath()))')
edit('identity.go','"github.com/xpzouying/xiaohongshu-mcp/xiaohongshu"', '"github.com/xpzouying/xiaohongshu-mcp/cookies"')
edit('main.go','\tconfigs.SetFingerprintSeed(configs.ResolveFingerprintSeed(\n\t\tcookies.NewLoadCookie(cookies.GetCookiesFilePath())))\n','')
edit('main.go','\t// 入口层解析出 seed 和代理，经 configs 透传给浏览器工厂。\n\t// seed 取值：环境变量 > 会话文件 > 新生成并写回，保证同一账号每次启动一致。','\t// Browser factories read the account fingerprint under operation ownership.')
edit('main.go','\t"github.com/xpzouying/xiaohongshu-mcp/cookies"\n','')
import re
for path in ['service.go','cmd/login/main.go']:
    edit(path,'saveCookies(page)', 'saveCookies(b)')
    p=src/path
    text=p.read_text()
    text,n=re.subn(r'func saveCookies\(page \*rod.Page\) error \{.*?\n\}',
        'func saveCookies(b *browser.Browser) error {\n ctx,cancel:=context.WithTimeout(context.Background(),35*time.Second);defer cancel()\n return b.PublishSession(ctx, "", cookies.AccountSite(cookies.GetCookiesFilePath()))\n}', text, flags=re.S)
    if n != 1:
        raise SystemExit(f'Unsupported session publisher: {path}')
    if path=='cmd/login/main.go':
        text=text.replace('"flag"', '"flag"\n "time"')
        text=text.replace('\tstore := cookies.NewLoadCookie(cookies.GetCookiesFilePath())\n','')
        text=text.replace('browser.WithFingerprintSeed(configs.ResolveFingerprintSeed(store)),','browser.WithAccountFingerprint(), browser.WithoutSessionRefresh(),')
    for imp in ['encoding/json','github.com/go-rod/rod']:
        if text.count(imp)==1:
            symbol=('json' if imp=='encoding/json' else 'rod')+'.'
            if symbol not in text:
                text=text.replace(f'\t"{imp}"\n','')
    p.write_text(text)

edit('service.go','s.waitScanInBackground(loginAction, page, deferFunc, timeout)','s.waitScanInBackground(loginAction, page, b, deferFunc, timeout)')
edit('service.go','loginAction *xiaohongshu.LoginAction, page *rod.Page, closeBrowser func()', 'loginAction *xiaohongshu.LoginAction, page *rod.Page, b *browser.Browser, closeBrowser func()')

# Legacy status and dedicated identity share the same positive/unknown evidence.
p=src/'service.go'
text=p.read_text()
a=text.index('func (s *XiaohongshuService) CheckLoginStatus(')
b=text.index('// GetLoginQrcode',a)
text=text[:a]+'''func (s *XiaohongshuService) CheckLoginStatus(ctx context.Context) (*LoginStatusResponse, error) {
 data,err:=s.GetMyIdentity(ctx,"")
 if err!=nil {
  if sessionidentity.FailureState(err)==sessionidentity.LoggedOut {return &LoginStatusResponse{},nil}
  return nil,err
 }
 uid,_:=data["userId"].(string)
 info,_:=data["userBasicInfo"].(map[string]any)
 name,_:=info["nickname"].(string)
 return &LoginStatusResponse{IsLoggedIn:true,Username:name,UserID:uid},nil
}

'''+text[b:]
p.write_text(text.replace('"context"', '"context"\n "github.com/xpzouying/xiaohongshu-mcp/sessionidentity"',1))

# Bound the whole note-read operation, not only HTTP or one navigation. The
# browser cleanup uses its independent context and must finish before releasing
# account ownership. This prevents the old 10-minute DOM wait outliving Node.
edit('service.go', 'func (s *XiaohongshuService) GetFeedDetailWithConfig(ctx context.Context, feedID, xsecToken string, loadAllComments bool, config xiaohongshu.CommentLoadConfig) (*FeedDetailResponse, error) {\n\tb := newBrowser()\n\tdefer b.Close()\n\n\tpage := b.NewPage()\n\tdefer page.Close()', '''func (s *XiaohongshuService) GetFeedDetailWithConfig(ctx context.Context, feedID, xsecToken string, loadAllComments bool, config xiaohongshu.CommentLoadConfig) (*FeedDetailResponse, error) {
 ctx, stop := browser.ReadContext(ctx)
 defer stop()
 b := openServiceBrowser(browser.MainlandOnly(), browser.WithStartupContext(ctx))
 defer b.Close()
 page, pageErr := b.NewPageContext(ctx)
 if pageErr != nil { return nil, pageErr }
 defer b.ClosePage(page)''')
# CDP writes may block before Rod observes ctx cancellation. Bound waiting for
# the action too; only verified browser shutdown may release its account lease.
edit('service.go', '"github.com/xpzouying/xiaohongshu-mcp/browser"', '"github.com/xpzouying/xiaohongshu-mcp/browser"\n headless_browser "github.com/xpzouying/xiaohongshu-mcp/browser/headless"')
edit('service.go', 'result, err := action.GetFeedDetailWithConfig(ctx, feedID, xsecToken, loadAllComments, config)', '''result, err := headless_browser.RunWithin(ctx, func() (*xiaohongshu.FeedDetailResponse, error) {
 return action.GetFeedDetailWithConfig(ctx, feedID, xsecToken, loadAllComments, config)
 })''')
