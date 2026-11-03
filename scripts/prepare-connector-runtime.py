#!/usr/bin/env python3
"""Apply checked, reviewable account-ownership overlay to a disposable upstream copy."""
import pathlib, shutil, sys
root = pathlib.Path(__file__).resolve().parent.parent
src = pathlib.Path(sys.argv[1]).resolve()
def edit(path, old, new, count=1):
    p = src / path
    text = p.read_text()
    if text.count(old) != count:
        raise SystemExit(f'Unsupported upstream {path}: expected {count} patch anchors')
    p.write_text(text.replace(old, new))
shutil.copytree(root/'tools/connector-runtime/accountlock',src/'accountlock',dirs_exist_ok=True)
shutil.copy(root/'tools/connector-runtime/browser/owned.go',src/'browser/owned.go')
shutil.copy(root/'tools/connector-runtime/cookies/owned_test.go',src/'cookies/owned_test.go')
edit('browser/browser.go','func NewBrowser(headless bool, options ...Option) *headless_browser.Browser {', '''func NewBrowser(headless bool, options ...Option) *Browser {
 return newOwnedBrowser(headless, acquireOperation(), options...)
}
func newOwnedBrowser(headless bool, lease *accountlock.Lease, options ...Option) *Browser {''')
edit('browser/browser.go','"fmt"','"fmt"\n "github.com/xpzouying/xiaohongshu-mcp/accountlock"')
edit('browser/browser.go','cookies.NewLoadCookie(cookiePath)','cookies.NewLoadCookie(cookiePath, lease)')
edit('browser/browser.go','return headless_browser.New(opts...)','return &Browser{Browser: headless_browser.New(opts...), lease: lease}')
# Session writes during login carry the precise owner capability. Other writes
# (including seed initialization and deletion) acquire the same bounded lock.
edit('cookies/cookies.go','"encoding/json"','"encoding/json"\n "context"\n "github.com/xpzouying/xiaohongshu-mcp/accountlock"')
edit('cookies/cookies.go','path string\n}', 'path string\n lease *accountlock.Lease\n}')
edit('cookies/cookies.go','func NewLoadCookie(path string) Cookier {','func NewLoadCookie(path string, leases ...*accountlock.Lease) Cookier {')
edit('cookies/cookies.go','return &localCookie{\n\t\tpath: path,\n\t}', 'c := &localCookie{path:path}\n if len(leases)>0 {c.lease=leases[0]}\n return c')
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
edit('service.go','func newBrowser() *headless_browser.Browser {','func newBrowser() *browser.Browser {')
for path in ['service.go','cmd/login/main.go']:
    edit(path,'saveCookies(page)', 'saveCookies(page, b)')
    edit(path,'func saveCookies(page *rod.Page) error {','func saveCookies(page *rod.Page, b *browser.Browser) error {')
    edit(path,'return cookieLoader.SaveCookies(data)','_ = cookieLoader\n return b.SessionStore().SaveCookies(data)')

edit('service.go','s.waitScanInBackground(loginAction, page, deferFunc, timeout)','s.waitScanInBackground(loginAction, page, b, deferFunc, timeout)')
edit('service.go','loginAction *xiaohongshu.LoginAction, page *rod.Page, closeBrowser func()', 'loginAction *xiaohongshu.LoginAction, page *rod.Page, b *browser.Browser, closeBrowser func()')
