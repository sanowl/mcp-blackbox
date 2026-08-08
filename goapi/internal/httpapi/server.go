package httpapi

import (
	"net/http"
	"time"

	"log/slog"

	"github.com/sanowl/mcp-blackbox/goapi/internal/config"
	"github.com/sanowl/mcp-blackbox/goapi/internal/events"
	"github.com/sanowl/mcp-blackbox/goapi/internal/mcpserver"
	"github.com/sanowl/mcp-blackbox/goapi/internal/replay"
	"github.com/sanowl/mcp-blackbox/goapi/internal/store"
)

const maxJSONBody = 1 << 20

type Options struct {
	Store   *store.Store
	Hub     *events.Hub
	Proxy   http.Handler
	Replays *replay.Runner
	Config  config.Config
	Logger  *slog.Logger
	Version string
	Started time.Time
}

type api struct {
	store   *store.Store
	hub     *events.Hub
	proxy   http.Handler
	replays *replay.Runner
	config  config.Config
	logger  *slog.Logger
	version string
	started time.Time
}

func New(options Options) http.Handler {
	instance := &api{
		store:   options.Store,
		hub:     options.Hub,
		proxy:   options.Proxy,
		replays: options.Replays,
		config:  options.Config,
		logger:  options.Logger,
		version: options.Version,
		started: options.Started,
	}

	mux := http.NewServeMux()
	instance.routes(mux)

	return chain(
		mux,
		recovery(options.Logger),
		requestLogger(options.Logger),
		cors(options.Config.CORSOrigins),
		apiKeyGuard(options.Config.APIKey, []string{"/t/", "/health", "/readyz", "/livez"}),
	)
}

func (a *api) routes(mux *http.ServeMux) {
	mux.HandleFunc("GET /health", a.handleHealth)
	mux.HandleFunc("GET /livez", a.handleLive)
	mux.HandleFunc("GET /readyz", a.handleReady)

	mux.HandleFunc("GET /targets", a.handleListTargets)
	mux.HandleFunc("POST /targets", a.handleCreateTarget)
	mux.HandleFunc("GET /targets/{id}", a.handleGetTarget)
	mux.HandleFunc("PATCH /targets/{id}", a.handleUpdateTarget)
	mux.HandleFunc("DELETE /targets/{id}", a.handleDeleteTarget)
	mux.HandleFunc("GET /targets/{id}/stats", a.handleTargetStats)
	mux.HandleFunc("GET /targets/{id}/issues", a.handleTargetIssues)
	mux.HandleFunc("GET /targets/{id}/tools", a.handleTargetTools)
	mux.HandleFunc("GET /targets/{id}/conformance", a.handleTargetConformance)

	mux.HandleFunc("GET /traces", a.handleListTraces)
	mux.HandleFunc("GET /traces/{id}", a.handleGetTrace)
	mux.HandleFunc("DELETE /traces/{id}", a.handleDeleteTrace)
	mux.HandleFunc("POST /traces/{id}/pin", a.handlePinTrace)
	mux.HandleFunc("DELETE /traces/{id}/pin", a.handleUnpinTrace)
	mux.HandleFunc("GET /traces/{id}/diff", a.handleDiffTraces)
	mux.HandleFunc("POST /traces/{id}/replay", a.handleReplayTrace)
	mux.HandleFunc("GET /traces/{id}/replays", a.handleListReplays)

	mux.Handle("POST /mcp", mcpserver.New(a.store, a.logger, a.version))

	stream := events.NewStream(a.hub, a.logger, a.config.CORSOrigins)
	socket := events.NewSocketIO(a.hub, a.logger, a.config.CORSOrigins)
	mux.Handle("GET /ws", stream)
	mux.Handle("GET /socket.io/", socket)

	for _, method := range []string{http.MethodGet, http.MethodPost, http.MethodDelete} {
		mux.Handle(method+" /t/{targetId}", a.proxy)
		mux.Handle(method+" /t/{targetId}/{path...}", a.proxy)
	}
}
