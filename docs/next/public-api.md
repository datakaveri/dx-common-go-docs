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
| `drivers/redis` (`drivers/redis/api-escape-hatches.txt`) | `Store.Client` | Redis features the cache has no opinion about: streams, Lua scripts, cluster topology. |
| `platform/grpc` | all | gRPC is a protocol, not a hidden driver: status codes and metadata are what a gRPC caller works with. |
| `platform/grpc/server` | `Registrar`, `Options.Interceptors` | Generated gRPC code registers itself on the gRPC server; extra interceptors run after the platform's own. |

All deprecated bridge hatches from Phases 3–5 were removed in Phase 6 ([ADR-0007](decisions/0007-nested-driver-modules.md)):

| Removed in Phase 6 | Replacement |
|---|---|
| `bootstrap.App.Log`, `httpx.RouterSpec.Logger`, grpc `server.Options.Log`, `amqp.Bus.WithLogger` (zap) | `App.Logger`, or leave the logger unset: the platform logger is the default |
| `authz/client.NewShadow`'s `*zap.Logger` parameter | dropped (no logger parameter) |
| `dxsql.WithTracer(pgx.QueryTracer)` | `platform/database/sql/pgx.Tracer` |
| `manifest.FromOpenAPI(*openapi3.T, …)` | `manifest.FromOpenAPIData(data []byte, …)`: the SDK parses the document |
| `cache/redis.NewStore(*redis.Client)` | `drivers/redis.Open(ctx, cfg)` |
| `ratelimit.Collector()` | nothing: the metric registers itself when the first limiter is built |

## What changed in Phase 6

- **Legacy packages deleted.** All 29 legacy top-level packages outside `platform/` were deleted in Phase 6, so the
  core module contains only `platform/`, `cmd/dx`, and `internal/`.
- **Driver modules checked separately.** `scripts/apiguard.sh` checks core `./platform/...` against
  `api-escape-hatches.txt` (13 permanent hatches, 0 deprecated entries) and each nested driver module
  (`drivers/s3`, `drivers/elastic`, `drivers/amqp`, `drivers/redis`) against its own allowlist (0 hatches in S3,
  Elasticsearch, and AMQP; 1 permanent `Store.Client` hatch in Redis).
