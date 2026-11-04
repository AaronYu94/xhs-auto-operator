"""Apply the read-only Rednote adapter to an isolated xiaohongshu-mcp checkout.

Never run against the checkout serving existing mainland accounts.
"""
from pathlib import Path
import shutil
import sys

root = Path(sys.argv[1]).resolve()
here = Path(__file__).resolve().parent
dual = '--dual' in sys.argv[2:]
if (root / 'xiaohongshu/site.go').exists():
    raise SystemExit('Adapter already installed; use a fresh isolated source copy')

def edit(name, old, new):
    path = root / name
    text = path.read_text()
    if old not in text:
        raise SystemExit(f'Unsupported upstream source: {name}')
    path.write_text(text.replace(old, new, 1))

shutil.copyfile(here / 'identity.go', root / 'identity.go')
shutil.copytree(here / 'sessionidentity', root / 'sessionidentity')
shutil.copyfile(here / 'site.go', root / 'xiaohongshu/site.go')
shutil.copyfile(here / 'site_test.go', root / 'xiaohongshu/site_test.go')
shutil.copyfile(here / 'profile_browser_test.go', root / 'xiaohongshu/profile_browser_test.go')
if dual:
    shutil.copyfile(here / 'dual_test.go', root / 'dual_test.go')
else:
    shutil.copyfile(here / 'readonly_test.go', root / 'readonly_test.go')
for name in ['login.go', 'navigate.go', 'feeds.go']:
    path = root / 'xiaohongshu' / name
    text = path.read_text()
    for url in ['https://www.xiaohongshu.com/explore', 'https://www.xiaohongshu.com']:
        text = text.replace('MustNavigate("'+url+'")', 'MustNavigate(SiteURL("'+url+'"))')
    path.write_text(text)

edit('xiaohongshu/login.go', '\tpp.MustNavigate(SiteURL("https://www.xiaohongshu.com/explore")).MustWaitLoad()', '''\tif RednoteEnabled() {
        if err := pp.Navigate(SiteURL("https://www.xiaohongshu.com/explore")); err != nil { return false, err }
        return WaitOwnProfile(pp) != "", nil
    }
\tpp.MustNavigate(SiteURL("https://www.xiaohongshu.com/explore")).MustWaitLoad()''')
edit('xiaohongshu/navigate.go', '\tpage.MustWaitStable()\n\n\t// Find and click', '''\t// Rednote needs the verified own link, not the rest of the home page.
\tif RednoteEnabled() {
        link, err := page.Eval(OwnProfileScript)
        if err != nil { return err }
        if link.Value.String() == "" { return fmt.Errorf("Rednote session is not logged in") }
        return page.Navigate(link.Value.String())
    }

\tpage.MustWaitStable()

\t// Find and click''')
edit('xiaohongshu/navigate.go', '"context"', '"context"\n "fmt"')
edit('xiaohongshu/navigate.go', '\tpage.MustNavigate(SiteURL(', '''\tif RednoteEnabled() {
        if err := page.Navigate(SiteURL("https://www.xiaohongshu.com/explore")); err != nil { return err }
        if WaitOwnProfile(page) == "" { return fmt.Errorf("Rednote session is not logged in") }
        return nil
    }
\tpage.MustNavigate(SiteURL(''')

# Advertise only the two operations being validated. No write or notification
# tools (notifications may clear unread state). REST is blocked separately.
server = root / 'mcp_server.go'
text = server.read_text().replace('registerTools(server, appServer)', 'registerTools(server, appServer)\n registerIdentityTool(server, appServer)')
import re
names = re.findall(r'Name:\s+"([a-z_]+)"', text[text.index('func registerTools'):])
remove = [n for n in names if n not in ('check_login_status', 'get_my_profile', 'get_my_identity', 'delete_cookies')]
if dual:
    text = text.replace('"runtime/debug"', '"runtime/debug"\n "github.com/xpzouying/xiaohongshu-mcp/xiaohongshu"')
    needle = 'return func(ctx context.Context, req *mcp.CallToolRequest, args T) (result *mcp.CallToolResult, resp any, err error) {'
    text = text.replace(needle, needle + '\n if !xiaohongshu.SiteToolAllowed(toolName) { return nil, nil, fmt.Errorf("Rednote session supports own-profile reads only") }')
else:
    text = text.replace('registerTools(server, appServer)',
        'registerTools(server, appServer)\n server.RemoveTools('+', '.join('"'+n+'"' for n in remove)+')')
server.write_text(text)

routes = root / 'routes.go'
text = routes.read_text()
if dual:
    text = text.replace('"net/http"', '"net/http"\n "github.com/xpzouying/xiaohongshu-mcp/xiaohongshu"')
    text = text.replace('api := protected.Group("/api/v1")', 'api := protected.Group("/api/v1")\n api.Use(func(c *gin.Context) { if xiaohongshu.RednoteEnabled() && !(c.Request.Method == "GET" && (c.Request.URL.Path == "/api/v1/login/status" || c.Request.URL.Path == "/api/v1/user/me")) { c.AbortWithStatus(403); return }; c.Next() })')
else:
    text = re.sub(r'^\s*api\.(?:GET|POST|DELETE)\("(?!/login/status"|/user/me")[^\n]+\n', '', text, flags=re.M)
routes.write_text(text)

# Full-profile reads expose the authenticated sidebar ID, including zero-note accounts.
edit('service.go', '"net/url"' if '"net/url"' in (root/'service.go').read_text() else '"fmt"', '"net/url"' if '"net/url"' in (root/'service.go').read_text() else '"fmt"\n "net/url"')
edit('service.go', 'type UserProfileResponse struct {', 'type UserProfileResponse struct {\n UserID string `json:"userId,omitempty"`')
edit('service.go', 'var result *xiaohongshu.UserProfileResponse\n', 'var result *xiaohongshu.UserProfileResponse\n var identityID string\n')
edit('service.go', 'result, err = action.GetMyProfileViaSidebar(ctx, parsed)\n\t\treturn err', '''result, err = action.GetMyProfileViaSidebar(ctx, parsed)
        if err != nil { return err }
        link, e := page.Eval(identityLinkScript); if e != nil { return e }
        own, e := url.Parse(link.Value.String()); if e != nil || own.Host == "" { return fmt.Errorf("own identity unavailable") }
        info,e:=page.Info();if e!=nil{return e};current,e:=url.Parse(info.URL)
        if e!=nil||current.Host!=own.Host||current.Path!=own.Path{return fmt.Errorf("own profile identity mismatch")}
        identityID=own.Path[len("/user/profile/"):]
        if len(identityID)>24 {identityID=identityID[:24]}
        return nil''')
# Limit the added field to the GetMyProfile response, not public-profile reads.
p=root/'service.go';text=p.read_text();idx=text.index('func (s *XiaohongshuService) GetMyProfile(')
text=text[:idx]+text[idx:].replace('response := &UserProfileResponse{', 'response := &UserProfileResponse{\n UserID: identityID,',1);p.write_text(text)
