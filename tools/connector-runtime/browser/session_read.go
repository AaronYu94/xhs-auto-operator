package browser

import (
	"context"
	"time"
)

// Leave room in the 120s MCP request for startup lease acquisition and the
// independently bounded session renewal/browser cleanup. The work deadline
// includes startup, page creation, navigation and all comment reads.
const ReadWorkBudget = 60 * time.Second

func ReadContext(parent context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(parent, ReadWorkBudget)
}
