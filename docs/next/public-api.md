---
title: Public API and escape hatches
description: The SDK's public API shows only standard-library and SDK types, except a short, checked list of named escape hatches.
---

# Public API and escape hatches

:::caution[Next-gen SDK: in development on `dev-next`]
This page describes dx-common-go's `dev-next` branch, not `dev`. Services on `dev` still use the APIs in the rest of
this site. See [Next-gen SDK](index.md) for what `dev-next` is and how to build against it.
:::

A service built on the SDK sees only two kinds of types: the Go standard library's and the SDK's own
([principle 2](principles.md)). The libraries underneath (the Postgres driver, the Redis client, the message broker
client, the metrics library, the OpenAPI parser) stay inside the SDK. That is what lets the SDK replace one of them
without a change in any service.

A **third-party type** here means a type from a package that is neither in the standard library nor in
dx-common-go, for example `*pgxpool.Pool` or `prometheus.Collector`. One such type in one exported signature is
enough to break the promise: every caller then imports that library to call the function, and swapping the library
becomes a change in every caller.

## The rule, and how it is checked

Every exported function, type, method, struct field and interface method under `platform/` is checked by
`scripts/apiguard.sh` (in CI as the `apiguard` job). It reads the type-checked API, not the import lines, so it also
finds a third-party type hidden in one parameter of an otherwise ordinary function.

The check passes only if every third-party type it finds is named in `api-escape-hatches.txt`, at the root of the
SDK. Each line there names a package, a symbol, a **kind** and a reason:

| Kind | Meaning | Extra check |
|---|---|---|
| `hatch` | A deliberate, documented way to reach a library. It stays. | — |
| `deprecated` | On its way out; its godoc names the replacement and the phase it is removed in. | The symbol's godoc must have a `Deprecated:` paragraph. |
| `bridge` | The `*zap.Logger` parameter of a symbol that stays; the parameter goes when the zap bridge is deleted (Phase 5). | — |

The list **only shrinks**. A line that matches nothing fails the check, so an exception cannot outlive the code it
excused. Adding a line is an API decision: it needs a reason in the file and an entry in `CHANGELOG.md`.

~~~mermaid
flowchart LR
  API["exported API under platform/<br/>(type-checked)"] --> G{"third-party<br/>type?"}
  G -- no --> OK["pass"]
  G -- yes --> L{"named in<br/>api-escape-hatches.txt?"}
  L -- no --> F1["fail: hide it behind an SDK type,<br/>or argue for an escape hatch"]
  L -- "yes, deprecated" --> D{"godoc says<br/>Deprecated:?"}
  D -- no --> F2["fail"]
  D -- yes --> OK
  L -- "yes, hatch / bridge" --> OK
~~~

## The escape hatches

An escape hatch is a named import path through which a service may reach the library underneath, for the features
the SDK has no opinion about. Naming it keeps the dependency **locatable**: "which services depend on the Postgres
driver directly?" is one search for one import path.

| Package | Symbols | What it is for |
|---|---|---|
| `platform/database/sql/pgx` | all (`Pool`, `Tracer`, `DBTX`) | The raw Postgres driver: `LISTEN`/`NOTIFY`, `COPY`, custom types, sqlc-generated code. A query on the raw pool does not join the request's transaction. |
| `platform/cache/redis` | `Store.Client` | Redis features the cache has no opinion about: streams, Lua scripts, cluster topology. |
| `platform/grpc` | all | gRPC is a protocol, not a hidden driver: status codes and metadata are what a gRPC caller works with. |
| `platform/grpc/server` | `Registrar`, `Options.Interceptors` | Generated gRPC code registers itself on the gRPC server; extra interceptors run after the platform's own. |

Everything else that still shows a third-party type is deprecated, with a replacement:

| Deprecated | Use instead | Removed in |
|---|---|---|
| `bootstrap.App.Log`, `httpx.RouterSpec.Logger`, grpc `server.Options.Log`, `amqp.Bus.WithLogger` (zap) | `App.Logger`, or leave the logger unset: the platform logger is the default | Phase 5 |
| `authz/client.NewShadow`'s `*zap.Logger` parameter (kind `bridge`) | pass `nil` | Phase 5 |
| `dxsql.WithTracer(pgx.QueryTracer)` | `platform/database/sql/pgx.Tracer` | Phase 6 |
| `manifest.FromOpenAPI(*openapi3.T, …)` | `manifest.FromOpenAPIData(data []byte, …)`: the SDK parses the document | Phase 6 |
| `cache/redis.NewStore(*redis.Client)` | `cache/redis.Open(ctx, cfg)` | Phase 6 |
| `ratelimit.Collector()` | nothing: the metric registers itself when the first limiter is built | Phase 6 |

## What changed for services

Nothing needs to change today: every service builds and passes its tests unchanged. When a service next touches the
code:

- **dx-gateway-go** calls `manifest.FromOpenAPI` after parsing the document itself. Pass the file's bytes to
  `manifest.FromOpenAPIData` instead and drop the parser import.
- **dx-gateway-go** gains the metric `dx_ratelimit_decisions_total` on `/metrics` once it builds against this version:
  rate-limit decisions by limiter and result (`allowed`, `limited`, `fail_open`, `fail_closed`). Before, the metric
  was never registered, so a limit failing open was invisible on dashboards.

## What is not covered yet

- **Legacy packages** (outside `platform/`) are not checked: they are deleted in Phase 6. A few `platform/` APIs still
  take a legacy SDK type (for example the authentication middleware's JWT configuration); moving those is Phase 4
  ("no `platform/` package imports a legacy package").
- **Driver packages are still public.** `platform/cache/redis`, `platform/events/amqp` and
  `platform/database/sql/pgx` are imported directly by a few services today, so they cannot move under `internal/`
  yet. Bootstrap builds these dependencies itself later in Phase 3; once no service imports them (Phase 5), the
  driver packages move under `internal/`, and only the named escape hatches stay public.
