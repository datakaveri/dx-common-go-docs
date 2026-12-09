---
title: Logging
description: log/slog in front, the platform pipeline behind it; correlation, error facts, redaction, testing, and the swap point.
---

# Logging

:::caution[Next-gen SDK: in development on `dev-next`]
This page describes dx-common-go's `dev-next` branch, not `dev`. Services on `dev` still use the APIs in the rest of
this site. See [Next-gen SDK](index.md) for what `dev-next` is and how to build against it.
:::

A service logs with the standard library's `log/slog`. The logger it holds is a `*slog.Logger`; everything that
decides what a line looks like and where it goes (format, redaction, correlation, sampling, the encoder) is inside
`platform/observability/log`, imported as `dxlog`. A service never imports a logging library. Why it is built this way
is recorded in [ADR-0001](decisions/0001-slog-logging-api.md).

## Front end and back end

`log/slog` is built in two halves. The **front end** is `*slog.Logger`: the methods code calls. It is a standard-library
type covered by Go's compatibility promise. The **back end** is anything implementing the four-method `slog.Handler`
interface. The logger turns each call into a `slog.Record` and hands it to the handler, which decides everything else.

The Linux kernel draws the same line. Programs call `read()` and `write()`, which never change; each filesystem plugs
in behind the VFS by filling a `struct file_operations`. `slog.Handler` is the SDK's `file_operations`: services call
the stable front end, and the SDK supplies what is behind it.

~~~mermaid
flowchart LR
  A["service code<br/>log.InfoContext(ctx, msg, attrs…)"] --> B["*slog.Logger<br/>(standard library)"]
  STD["std log, slog.Default<br/>(libraries)"] -->|"slog.SetDefault<br/>by bootstrap"| B
  B --> P
  subgraph P["platform pipeline (dx-common-go, unexported)"]
    direction LR
    H1["level gate"] --> H2["sampler<br/>JSON only"] --> H3["correlation<br/>ctx attrs, trace_id, span_id"] --> H4["error facts<br/>dependency, target, grpc_code, timeout"] --> H5["redaction<br/>drop secret keys, mask bearer values"]
  end
  P --> H6["backend.go<br/>THE swap point<br/>JSON or console"]
  H6 --> O["stderr → collector"]
~~~

## Getting a logger

Bootstrap builds the logger once, after config is loaded, and hands it over as `app.Logger`. It also installs it as
`slog.Default`, so the standard `log` package and any library logging through `slog` land in the same stream.

~~~go
Wire: func(ctx context.Context, app *bootstrap.App[config.Config]) (http.Handler, error) {
    svc := orders.NewService(repo, app.Logger) // a *slog.Logger, like any dependency
    ...
}
~~~

Pass the logger to the components that log, as a constructor argument. Do not read it from a context or a global.

Platform components (router, gRPC server, event bus, executor, SQL tracer) need no logger: given none, they use the
platform logger. A binary that does not run under bootstrap builds its logger with `dxlog.New`:

~~~go
log, err := dxlog.New(dxlog.Config{
    Level:   "info", // debug | info | warn | error; anything else is an error
    Format:  "auto", // auto (console at a terminal, JSON elsewhere) | json | console
    Service: "dx-ogc-worker",
    Version: version,
})
~~~

## Writing a line

~~~go
s.log.InfoContext(ctx, "order created", slog.String("order_id", id), slog.Int("items", n))
s.log.WarnContext(ctx, "mail not sent", slog.String("order_id", id), dxlog.Err(err))
~~~

- **Always a `*Context` method** when a context is in scope. The context is where the correlation lives.
- **Typed attributes** (`slog.String`, `slog.Int`, `slog.Duration`, `dxlog.Err`). Alternating key/value arguments
  compile with a missing value and log `!BADKEY`; the linter refuses them.
- **Errors with `dxlog.Err(err)`.** It writes the error under `error`. When the error carries them, the pipeline adds
  `dependency` and `target` (from `perrors.Dependency`), `grpc_code`, and `timeout`. Use
  `dxlog.IsDependencyFailure(err)` to choose WARN over ERROR.
- **The message is a constant**, lowercase, `<thing> <what happened>`: `order created`, `send failed; will retry`.
  The variable parts are attributes, so a search by message finds every occurrence.

## Correlation comes from the context

Every line logged with a context carries what the platform put on it. No service code is needed:

| Where the line is logged | Attributes it carries |
|---|---|
| During an HTTP request | `request_id` (the caller's `X-Request-ID` or a new one); `user_id` once authenticated |
| During a gRPC call | `request_id` from the caller's `x-request-id` metadata |
| In an event consumer | `topic`, `group`, `event_id` |
| In an `app.Go` / `app.Background` worker | `worker` |
| In an executor task | `task` |
| Anywhere a span is active | `trace_id`, `span_id` |

To add your own for everything logged below a point, put it on the context:

~~~go
ctx = dxlog.With(ctx, slog.String("order_id", id))
s.payments.Charge(ctx, order) // its lines carry order_id too
~~~

A key the call site writes itself wins over the same key from the context, so no line names a key twice.

## What the line looks like

JSON, for containers (one object per line):

~~~json
{"ts":"2026-12-09T17:19:35.515+0530","level":"info","caller":"http/stack.go:238","msg":"request","service":"dx-user-go","version":"v1.4.0","method":"GET","path":"/iudx/v2/auth/user","status":401,"duration_ms":0.2,"bytes":104,"request_id":"req-401","remote_addr":"10.0.3.7:59738"}
~~~

Console, at a terminal:

~~~text
time=17:19:35.515 level=INFO caller=http/stack.go:238 msg=request method=GET path=/iudx/v2/auth/user status=401 request_id=req-401
~~~

| Key | Meaning |
|---|---|
| `ts` | ISO 8601 time with milliseconds and offset |
| `level` | `debug`, `info`, `warn`, `error` |
| `caller` | `package/file.go:line` of the log call |
| `msg` | The constant message |
| `service`, `version` | Set by bootstrap; JSON only, since a console reader knows what they started |
| durations | Seconds as a float for `slog.Duration`; by convention, name millisecond fields `*_ms` |

## Levels

| Level | Use it for |
|---|---|
| **ERROR** | Something is broken and **a person has to act**: a bug (500), data that no longer agrees, a retry that gave up. |
| **WARN** | A failure that was **handled** (retried, degraded, skipped) and needs no action yet: a dependency down (502/503/504). |
| **INFO** | **One line per business state change**, and start-up facts. |
| **DEBUG** | Detail for troubleshooting. Off in production. Health-probe and `/metrics` request lines. |

A 4xx is the client's mistake: neither WARN nor ERROR. The request line already records its status.

## What the platform logs for you

- **One request line per HTTP request** (`msg=request`): `method path status duration_ms bytes request_id user_id
  remote_addr`.
- **One cause line per 5xx** (`msg="request failed"`), on the same `request_id`: WARN for 502/503/504 or a dependency
  failure, ERROR otherwise. So **return errors; don't log them** at the call site as well.
- **One line per failed gRPC call** (`msg="grpc call failed"`, WARN) and per call at DEBUG.
- **Panics** in handlers, gRPC calls, jobs and tasks, with the stack. No other line carries a stack.
- **Boot and shutdown**: `listening`, `shutting down`, `stopped`, failed closers, restarting workers.

## Never logged

The pipeline drops these keys wherever they appear, in any letter case and at any nesting depth: `authorization`,
`x-dx-workload`, `cookie`, `set-cookie`, `password`, `secret`, `client_secret`, `workload_secret`, `token`,
`access_token`, `refresh_token`, `id_token`, `api_key`, `apikey`. In every string value, error text and message it
replaces `Bearer <token>` with `bearer ***`.

That is a safety net, not a licence. Do not log email addresses (mask them: `p***@acme.in`), names, or free text a
user typed: it is stored already.

## Testing log output

`logtest` records what a component logs, through the real pipeline:

~~~go
func TestRetryIsLogged(t *testing.T) {
    log, rec := logtest.New(t)
    svc := orders.NewService(repo, log)

    _ = svc.Place(ctx, order)

    e, ok := rec.Find("payment failed; will retry")
    if !ok {
        t.Fatalf("no retry line; got %v", rec.Lines())
    }
    if e.Level != "warn" || e.Str("order_id") != order.ID {
        t.Errorf("got %s %v", e.Level, e.Attrs)
    }
}
~~~

`rec.Count(msg)`, `rec.Entries()` and `rec.Reset()` cover the rest. A test that needs no log output passes
`slog.New(slog.DiscardHandler)`.

## Swapping the back end

Exactly one unexported function chooses what is behind the pipeline:

~~~go
// platform/observability/log/backend.go
func newBackend(w io.Writer, console bool, level slog.Leveler) slog.Handler {
    if console {
        return slog.NewTextHandler(w, &slog.HandlerOptions{Level: level, AddSource: true, ReplaceAttr: consoleShape})
    }
    return slog.NewJSONHandler(w, &slog.HandlerOptions{Level: level, AddSource: true, ReplaceAttr: jsonShape})
}
~~~

To ship logs over OTLP instead, it would return `otelslog.NewHandler(service)`; to use zap's encoder for speed,
`zapslog.NewHandler(core)`. Every service changes behaviour with the next SDK release, and no service file changes,
because no service can name anything behind `*slog.Logger`. The golden tests in the package
(`TestJSONShapeMatchesZap`) and the `testing/slogtest` conformance suite are what a swap must keep green.

## Cost

Measured with `go test -bench . -benchmem ./logging/` (Intel Core Ultra 5 225U, JSON to `io.Discard`, sampling off),
against the zap logger it replaced:

| Line | zap | slog pipeline |
|---|---|---|
| Request line, 6 attributes plus `request_id` | ~3.6 µs, 919 B, 4 allocs | ~3.7 µs, 842 B, 11 allocs |
| Error line with `error` | ~2.3 µs, 649 B, 4 allocs | ~2.6 µs, 520 B, 9 allocs |
| Disabled DEBUG line | ~97 ns, 128 B, 1 alloc | ~19 ns, 0 B, 0 allocs |

The two are within the noise of each other on enabled lines; a disabled line is five times cheaper.

## Enforcement

The rules above are checked by `golangci-lint` with the SDK's lint settings:

- `depguard` denies `go.uber.org/zap`, the deprecated `logging` package, `logrus` and the standard `log` package;
- `sloglint` requires typed attributes (`attr-only`), a `*Context` method where a context is in scope
  (`context: scope`), constant messages and `snake_case` keys.

## Moving from zap

The `logging` package and `App.Log` are a deprecated bridge: a service that still passes a `*zap.Logger` keeps
compiling, and its lines go through the same pipeline. See [Migrating from zap to slog](migrate-zap-to-slog.md).
