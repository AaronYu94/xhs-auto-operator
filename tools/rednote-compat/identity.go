package main

import (
	"context"
	"encoding/json"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/xpzouying/xiaohongshu-mcp/sessionidentity"
	"github.com/xpzouying/xiaohongshu-mcp/xiaohongshu"
	"time"
)

const identityLinkScript = sessionidentity.LinkScript

var identityUID = sessionidentity.UID

func (s *XiaohongshuService) GetMyIdentity(ctx context.Context, expectedUID string) (map[string]any, error) {
	ctx, cancel := context.WithTimeout(ctx, 35*time.Second)
	defer cancel()
	b := newBrowser()
	defer b.Close()
	page := b.NewPage()
	defer page.Close()
	return sessionidentity.Read(ctx, page, xiaohongshu.SiteURL("https://www.xiaohongshu.com/explore"))
}

type identityInput struct {
	ExpectedUID string `json:"expected_uid,omitempty" jsonschema:"Previously verified UID for this managed account"`
}

func registerIdentityTool(server *mcp.Server, app *AppServer) {
	mcp.AddTool(server, &mcp.Tool{Name: "get_my_identity", Description: "Read signed-in account identity without waiting for notes"},
		withPanicRecovery("get_my_identity", func(ctx context.Context, req *mcp.CallToolRequest, args identityInput) (*mcp.CallToolResult, any, error) {
			data, err := app.xiaohongshuService.GetMyIdentity(ctx, args.ExpectedUID)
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
