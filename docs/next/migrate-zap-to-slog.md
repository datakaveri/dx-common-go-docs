---
title: Migrating from zap to slog
description: The mechanical recipe for moving a service's logging off zap, with dx-user-go as the worked example.
---

# Migrating from zap to slog

:::caution[Next-gen SDK: in development on `dev-next`]
This page describes dx-common-go's `dev-next` branch, not `dev`. Services on `dev` still use the APIs in the rest of
this site. See [Next-gen SDK](index.md) for what `dev-next` is and how to build against it.
:::

From v0.3.0 the SDK logs through `log/slog` ([Logging](logging.md)). A service that still uses zap keeps
compiling: `App.Log`, `RouterSpec.Logger`, `grpc/server.Options.Log` and the `logging` package are a deprecated bridge
onto the same pipeline. This guide moves a service off the bridge. dx-user-go was moved this way (branch
`refactor/slog-logging`): 25 files, about an hour, with no behaviour change except better correlation.

## Before you start

- The service runs under `platform/bootstrap`. (A service on the legacy `httpserver` should move to bootstrap first.)
- Its go.mod requires dx-common-go v0.3.0 or later.

## 1. The composition root

| Before | After |
|---|---|
| `app.Log` | `app.Logger` |
| `httpx.RouterSpec{..., Logger: app.Log}` | delete the field: the router logs to the platform logger |
| `grpcserver.Options{Log: app.Log, ...}` | delete the field |
| `bus.WithLogger(app.Log)` | delete the call |
| `rabbitmq.PublisherConfig{..., Logger: log}` | delete the field |
| `email.NewSender(cfg, pub, src, app.Log)` | `email.NewSender(cfg, pub, src, nil)` (nil means the platform logger) |
| `auditing.NewPublisher(cfg, app.Log)` | `auditing.NewPublisher(cfg, app.Logger)` |
| `scheduler.New(log)`, `httpx.WithLogger(log)`, `dxsql.WithLogger(log)` | pass `app.Logger`, or leave out the option |

## 2. Types and calls

Replace mechanically, file by file:

| zap | slog |
|---|---|
| `import "go.uber.org/zap"` | `import "log/slog"` and, for errors, `dxlog "github.com/datakaveri/dx-common-go/platform/observability/log"` |
| `*zap.Logger` | `*slog.Logger` |
| `zap.String(k, v)`, `zap.Int`, `zap.Bool`, `zap.Duration`, `zap.Time` | `slog.String(k, v)`, `slog.Int`, `slog.Bool`, `slog.Duration`, `slog.Time` |
| `zap.Int64`, `zap.Float64` | `slog.Int64`, `slog.Float64` |
| `zap.Strings(k, v)`, `zap.Any(k, v)` | `slog.Any(k, v)` |
| `zap.Error(err)`, `logging.ErrorFields(err)...` | `dxlog.Err(err)` |
| `log.Info(msg, ...)` with `ctx` in scope | `log.InfoContext(ctx, msg, ...)` (same for Debug, Warn, Error) |
| `log.Info(msg, ...)` with no context (boot code) | `log.Info(msg, ...)` |
| `logging.FromOr(ctx, s.log).Info(...)` | `s.log.InfoContext(ctx, ...)` |
| `logging.From(ctx)` | the component's own logger, with a `*Context` call |
| `logger.With(zap.String("order_id", id))` for a request | `ctx = dxlog.With(ctx, slog.String("order_id", id))` |
| `logging.IsDependencyFailure(err)` | `dxlog.IsDependencyFailure(err)` |
| `log.Fatal(...)` | return the error; bootstrap prints it and exits non-zero |
| `if log == nil { log = zap.NewNop() }` | `if log == nil { log = slog.Default() }`, or require the argument |

When a helper logs but has no context, give it one: dx-user-go's `rejectDelegation` gained a `ctx` parameter so its
WARN line carries the gRPC caller's `request_id`.

## 3. Tests

| zap | slog |
|---|---|
| `zap.NewNop()` | `slog.New(slog.DiscardHandler)` |
| `observer.New(level)` then `zap.New(core)` | `log, rec := logtest.New(t)` |
| `logs.FilterMessage(m).Len()` | `rec.Count(m)` |
| `logs.FilterMessage(m).All()[0].ContextMap()[k]` | `e, _ := rec.Find(m); e.Str(k)` (or `e.Attrs[k]`) |
| `bootstrap.App{Log: zap.New(core)}` | `bootstrap.App{Logger: log}` |

`logtest` records through the real pipeline, so a test sees exactly the keys production writes, including redaction.

## 4. Dependencies and dead code

- Delete logger fields that are never read; dx-user-go had one on its HTTP handler.
- Run `go mod tidy`. zap becomes `// indirect` (dx-common-go still needs it for the bridge until Phase 5).

## 5. Lock it in

Add the logging rules to the service's `.golangci.yml`, so zap cannot come back:

~~~yaml
linters:
  enable: [depguard, forbidigo, sloglint]
  settings:
    depguard:
      rules:
        one-way-to-log:
          files: ["$all"]
          deny:
            - pkg: go.uber.org/zap
              desc: "log with log/slog (app.Logger, *Context methods, dxlog.Err)."
            - pkg: github.com/datakaveri/dx-common-go/logging
              desc: "deprecated zap bridge; use log/slog and platform/observability/log."
            - pkg: "log$"
              desc: "log with log/slog and a *Context method."
    sloglint:
      attr-only: true
      context: scope
      static-msg: true
      key-naming-case: snake
    forbidigo:
      forbid:
        - pattern: ^fmt\.Print.*$
          msg: "a service writes to its logger, not to stdout"
~~~

golangci-lint must be v2.15 or later: older versions cannot read the export data of Go 1.26+ and fail every package.

## 6. Verify

1. `go build ./... && go vet ./... && go test -race ./...`
2. `grep -rn 'go.uber.org/zap' --include=*.go .` finds nothing.
3. `golangci-lint run ./...` reports no new findings.
4. Boot the service with `LOG_FORMAT=json` and send one request with an `X-Request-ID` header. Every line of that
   request carries the same `request_id`; the token in `Authorization` appears nowhere; a SIGTERM logs
   `shutting down` and `stopped`.
