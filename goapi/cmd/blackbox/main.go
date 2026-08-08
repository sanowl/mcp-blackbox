package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"sync"
	"syscall"
	"time"

	"github.com/sanowl/mcp-blackbox/goapi/internal/config"
	"github.com/sanowl/mcp-blackbox/goapi/internal/events"
	"github.com/sanowl/mcp-blackbox/goapi/internal/httpapi"
	"github.com/sanowl/mcp-blackbox/goapi/internal/proxy"
	"github.com/sanowl/mcp-blackbox/goapi/internal/redact"
	"github.com/sanowl/mcp-blackbox/goapi/internal/replay"
	"github.com/sanowl/mcp-blackbox/goapi/internal/retention"
	"github.com/sanowl/mcp-blackbox/goapi/internal/store"
)

var version = "dev"

func main() {
	envFile := flag.String("env", ".env", "path to an env file loaded before the process environment")
	showVersion := flag.Bool("version", false, "print the build version and exit")
	flag.Parse()

	if *showVersion {
		fmt.Println(version)
		return
	}

	if err := run(*envFile); err != nil {
		slog.Error("mcp-blackbox exited", "error", err)
		os.Exit(1)
	}
}

func run(envFile string) error {
	if err := config.LoadDotEnv(envFile); err != nil {
		return fmt.Errorf("read env file: %w", err)
	}

	settings, err := config.Load(os.LookupEnv)
	if err != nil {
		return err
	}

	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: settings.LogLevel}))
	slog.SetDefault(logger)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	startupCtx, cancelStartup := context.WithTimeout(ctx, 30*time.Second)
	defer cancelStartup()

	database, err := store.Open(startupCtx, settings.DatabaseURL)
	if err != nil {
		return err
	}
	defer database.Close()

	if err := database.Migrate(startupCtx); err != nil {
		return err
	}

	hub := events.NewHub()
	redactor := redact.New(settings.RedactionKeys, settings.RedactionPaths)

	recorder := proxy.New(database, database, hub, redactor, proxy.Config{
		Timeout:             settings.ProxyTimeout,
		StreamIdleTimeout:   settings.StreamIdleTimeout,
		MaxCapturedBytes:    settings.MaxCapturedBytes,
		MaxRequestBytes:     settings.MaxRequestBytes,
		MaxFrames:           settings.MaxFramesPerTrace,
		AllowPrivateTargets: settings.AllowPrivateTargets,
	}, logger)

	replays := replay.NewRunner(redactor, replay.Config{
		Timeout:             settings.ProxyTimeout,
		AllowPrivateTargets: settings.AllowPrivateTargets,
	})

	handler := httpapi.New(httpapi.Options{
		Store:   database,
		Hub:     hub,
		Proxy:   recorder,
		Replays: replays,
		Config:  settings,
		Logger:  logger,
		Version: version,
		Started: time.Now(),
	})

	server := &http.Server{
		Addr:              net.JoinHostPort("", strconv.Itoa(settings.Port)),
		Handler:           handler,
		ReadHeaderTimeout: 15 * time.Second,
		IdleTimeout:       120 * time.Second,
		ErrorLog:          slog.NewLogLogger(logger.Handler(), slog.LevelWarn),
	}

	sweeper := retention.New(database, settings.TracesKeptPerTarget, settings.RetentionInterval, logger)

	var workers sync.WaitGroup
	workers.Add(1)
	go func() {
		defer workers.Done()
		sweeper.Run(ctx)
	}()

	serverErrors := make(chan error, 1)
	go func() {
		logger.Info("mcp-blackbox listening",
			"port", settings.Port,
			"version", version,
			"keptPerTarget", settings.TracesKeptPerTarget,
			"authRequired", settings.APIKey != "",
		)
		serverErrors <- server.ListenAndServe()
	}()

	var runErr error

	select {
	case err := <-serverErrors:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			runErr = err
		}
	case <-ctx.Done():
		logger.Info("shutting down")
	}

	shutdownCtx, cancelShutdown := context.WithTimeout(context.Background(), settings.ShutdownTimeout)
	defer cancelShutdown()

	if err := server.Shutdown(shutdownCtx); err != nil {
		server.Close()
	}

	stop()
	workers.Wait()

	return runErr
}
