---
title: "ADR-0001: log/slog is the logging API"
description: Services log through the standard library's log/slog; the SDK owns the slog.Handler behind it.
---

# ADR-0001: log/slog is the logging API

:::caution[Next-gen SDK: in development on `dev-next`]
This page describes dx-common-go's `dev-next` branch, not `dev`. Services on `dev` still use the APIs in the rest of
this site. See [Next-gen SDK](../index.md) for what `dev-next` is and how to build against it.
:::

**Status:** accepted for `dev-next`, 2026-12-09; takes effect on `dev` when `dev-next` is promoted. **Supersedes (on promotion):** OBSERVABILITY decision D-08 ("keep zap") and PLATFORM-ARCHITECTURE
§7.1's logging row, in cdpg-claude.

## Context

Services logged through zap, and zap was part of the SDK's public API: `App.Log *zap.Logger`, `RouterSpec.Logger`,
`grpc/server.Options.Log`, `httpx.WithLogger`, `dxsql.WithLogger`, `Bus.WithLogger`, and twenty-one more exported
sites in the legacy packages. 43 SDK files imported zap. That had four costs:

1. **Every service was coupled to zap.** Changing the logging library meant changing every service.
2. **Two builders disagreed.** `logging.New` wrote the time under `time` and fell back to info on a bad level;
   `bootstrap.newLogger` wrote `ts` and failed. Both fed live dashboards.
3. **Lines went nowhere.** Sixteen places turned a nil logger into `zap.NewNop()`, silently. `auth/jwt` logged through
   `slog.Default()` and so bypassed JSON and redaction.
4. **Correlation stopped at HTTP.** Only the HTTP stack put `request_id` on a request's lines; gRPC calls, consumers,
   workers and tasks did not.

## Decision

1. **The API is `*slog.Logger`.** Services hold one, receive it as `app.Logger`, and log with the `*Context` methods,
   typed attributes and `dxlog.Err(err)`. No dx-owned logger type.
2. **The SDK owns the `slog.Handler`.** `platform/observability/log` builds the only pipeline: level gate, sampler,
   correlation from the context, error facts, redaction, then one unexported `newBackend` that chooses the encoder.
   That function is the swap point.
3. **Correlation lives on the context** (`dxlog.With`), never as a logger stored in it. Every platform boundary (HTTP,
   gRPC, consumers, workers, tasks) adds its identifiers.
4. **Nil means the platform logger.** Bootstrap installs `app.Logger` as `slog.Default`; a component given no logger
   uses it.
5. **Bridge, then delete.** `App.Log`, the zap-typed fields and the `logging` package stay, deprecated, writing through
   the same pipeline, until no service uses them (roadmap Phase 5).
6. **Enforced by lint:** `depguard` bans zap outside the bridge and the standard `log` package; `sloglint` requires
   typed attributes, `*Context` calls, constant messages and `snake_case` keys.

## Why slog and not a dx-owned Logger type

A wrapper type would not give a better swap point: the swap point is the handler either way. What it would cost:

- **It repeats the standard library.** Levels, attributes, groups, context passing, lazy values (`LogValuer`) and a
  handler conformance suite (`testing/slogtest`) already exist and are maintained by the Go team.
- **Adapters everywhere.** `http.Server.ErrorLog` takes a `*log.Logger` (`slog.NewLogLogger` gives one);
  `slog.SetDefault` captures the `log` package; libraries increasingly accept `*slog.Logger`. A custom type needs a
  converter, written and tested by us, for each.
- **One more thing to learn.** New teams and p3dx already know slog from the Go documentation.
- **What a wrapper would enforce, lint enforces at no runtime cost.**

slog was designed for exactly this split: "We divided the API into a frontend, `Logger`, that calls a backend
interface, `Handler`" ([go.dev/blog/slog](https://go.dev/blog/slog)), so that it could be "a common framework that all
the other structured logging packages can share". zap itself ships a `slog.Handler`
([zapslog](https://pkg.go.dev/go.uber.org/zap/exp/zapslog)), as does OpenTelemetry
([otelslog](https://pkg.go.dev/go.opentelemetry.io/contrib/bridges/otelslog)): either can sit behind the pipeline.

## Consequences

- No service file names a logging library. Changing the encoder, adding OTLP log export or going back to zap's
  encoder is a change to `backend.go` and a release.
- The JSON shape is unchanged (`ts`, lowercase `level`, `caller`, `msg`, `service`, `version`), pinned by golden
  tests. The console format becomes slog's text format, without colour.
- Performance is on par: within noise on enabled lines, five times cheaper on disabled ones (see
  [Logging → Cost](../logging.md#cost)).
- Every line logged under a context is correlated, at every boundary, with no service code.
- Until Phase 5, the SDK carries the zap dependency for the bridge, and 36 files sit on the lint ratchet.

## References

- [log/slog package](https://pkg.go.dev/log/slog) · [proposal golang/go#56345](https://github.com/golang/go/issues/56345)
  · [A Guide to Writing slog Handlers](https://github.com/golang/example/tree/master/slog-handler-guide)
- [sloglint](https://github.com/go-simpler/sloglint)
