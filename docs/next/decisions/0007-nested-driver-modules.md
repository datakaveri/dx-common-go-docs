---
title: "ADR-0007: Nested driver modules and legacy deletion"
description: Heavy infrastructure drivers, test containers, and shared gRPC contracts live in independent nested Go modules while PostgreSQL stays in core; the legacy tree and zap bridge are deleted.
---

# ADR-0007: Nested driver modules and legacy deletion

:::caution[Next-gen SDK: in development on `dev-next`]
This page describes dx-common-go's `dev-next` branch, not `dev`. Services on `dev` still use the APIs in the rest of
this site. See [Next-gen SDK](../index.md) for what `dev-next` is and how to build against it.
:::

**Status:** accepted for `dev-next`, 2026-12-19. Roadmap Phase 6 (`v1.0.0` structure).

## Context

In Go, a **module** (defined by a `go.mod` file) is the unit of dependency download and security scanning. Even when a
program only compiles the packages it imports, `go.mod` and `go.sum` record every direct and transitive library needed
by the modules it requires. Before Phase 6, `dx-common-go` shipped its core mechanisms, legacy packages, logging
bridge, all heavy infrastructure clients (Amazon Web Services S3, Elasticsearch, RabbitMQ, Redis), and Docker-based
test helpers (`testcontainers-go`) in one root `go.mod`.

As a result, a plain HTTP API on PostgreSQL (`examples/quickstart`) listed Amazon Web Services (AWS) SDK v2,
Elasticsearch, RabbitMQ, Redis, Gin, Zap, and container libraries in its dependency graph. Meanwhile, Phase 5 finished
migrating all 26 DX Go services off the legacy packages, Gin, and Zap, so keeping the legacy tree and bridge alive no
longer served any service on `dev-next`.

## Decision

Approved by the platform owner on 2026-12-19:

1. **Delete the legacy tree, Gin, and Zap bridge.** Remove all 29 legacy top-level packages, `internal/logging` and
   `internal/logx`, Gin error helpers, and every Phase 6 deprecated escape hatch. Every public logging parameter now
   takes `*slog.Logger` directly. For `dx-acl-go`'s transitional legacy outbox drain, move the minimal drain logic into
   `dx-acl-go/internal/legacyoutbox` (on `platform/database/sql`) until operations confirms staging and production old
   tables are empty, allowing `dx-common-go/messaging/outbox` to be deleted completely.
2. **Consolidate shared gRPC contracts in `apis/`.** Move `grpc/{appidpb,cataloguepb,creditspb,userpb}` unchanged into
   the standalone `apis` module (`apis/{appidpb,cataloguepb,creditspb,userpb}`), preserving exact Protocol Buffers
   service names, RPC names, and wire descriptors.
3. **Keep PostgreSQL (`pgx` and `golang-migrate`) in the core module.** A plain JSON API on PostgreSQL is the SDK's
   baseline experience (`profile.Plain()`, `profile.DX()`, `bootstrap` migrations, and `platform/database/sql`), so
   keeping PostgreSQL in core avoids adding a second module to `examples/quickstart` and 18+ services.
4. **Split heavy drivers and test helpers into top-level nested Go modules (Option 3 layout):**

```mermaid
flowchart TD
    APIS["apis (gRPC contracts)"]
    CORE["dx-common-go (core + PostgreSQL)"]
    S3["drivers/s3 (AWS SDK v2)"]
    ES["drivers/elastic (Elasticsearch)"]
    AMQP["drivers/amqp (RabbitMQ)"]
    REDIS["drivers/redis (Redis)"]
    APPID["platform/profile/dxappid"]
    DXTEST["dxtest (testcontainers + integration)"]

    S3 --> CORE
    ES --> CORE
    AMQP --> CORE
    REDIS --> CORE
    APPID --> CORE
    APPID --> APIS
    APPID --> AMQP
    DXTEST --> CORE
    DXTEST --> AMQP
    DXTEST --> REDIS
```

| Module | Contents | Dependencies removed from core |
|---|---|---|
| `github.com/datakaveri/dx-common-go` | Core `platform/*`, `cmd/dx`, PostgreSQL (`pgx` + `golang-migrate`), `profile.Plain()`, `profile.DX()`, `platform/profile/dxaccess` | Zero AWS, Elasticsearch, RabbitMQ, Redis, Testcontainers, Gin, Zap, or `apis` |
| `github.com/datakaveri/dx-common-go/apis` | `apis/{acl,catalogue,user}/v1` plus moved `apis/{appidpb,cataloguepb,creditspb,userpb}` | Shared wire contracts versioned independently |
| `github.com/datakaveri/dx-common-go/drivers/s3` | `s3`, `s3/sts`, `s3.MinIO`, `s3.S3` stack drivers | AWS SDK v2 |
| `github.com/datakaveri/dx-common-go/drivers/elastic` | `elastic`, `elastic/{client,indexing,mapping,query,repository}`, `elastic.Elasticsearch` | `go-elasticsearch/v8` |
| `github.com/datakaveri/dx-common-go/drivers/amqp` | `amqp`, `amqp/queue`, `amqp.RabbitMQ` stack driver; registers itself with `platform/audit.RegisterOpener` | `amqp091-go` |
| `github.com/datakaveri/dx-common-go/drivers/redis` | `redis`, `redis.Redis` stack driver | `go-redis/v9`, `redisotel` |
| `github.com/datakaveri/dx-common-go/platform/profile/dxappid` | DX application-credential gRPC client and AMQP revocation consumer | Keeps `apis` and `drivers/amqp` out of core |
| `github.com/datakaveri/dx-common-go/dxtest` | `dxtest/{containers,keycloak,fixtures,coverage,integration/*}` | `testcontainers-go` and Docker client libraries |

5. **Decouple `platform/audit.Open` via driver registration.** `platform/audit` exports `RegisterOpener` (mirroring Go's
   `database/sql` driver pattern), and `drivers/amqp` registers itself in `init()`. Services that call `audit.Open`
   keep their existing code unchanged while importing `drivers/amqp`, and core `platform/audit` has zero RabbitMQ
   dependency.
6. **Keep the dependency graph strictly acyclic.** Container-based SDK integration tests move into
   `dxtest/integration/`, and core unit tests use an internal pure-Go fake Keycloak server (`internal/testkeycloak`,
   re-exported by `dxtest/keycloak`), so neither core nor any driver module depends on `dxtest`.

## Consequences

- `examples/quickstart` (now its own standalone module `examples/quickstart/go.mod`) requires **only**
  `github.com/datakaveri/dx-common-go`, with zero AWS, Elasticsearch, RabbitMQ, Redis, Testcontainers, Gin, or Zap
  entries in `go.mod` or `go.sum`.
- Core-only DX services (such as `dx-officer-app-backend-go`, `dx-sadx-adaptor-go`, `dx-trust-anchor-go`, and
  `dx-trust-store-go`) shed ~25–27 indirect modules and ~125 `go.sum` lines.
- Public API surface checks (`scripts/apiguard.sh`) enforce the seal across both core `./platform/...` (13 permanent
  protocol/pgx escape hatches) and `./drivers/*` (0 hatches in S3, Elasticsearch, AMQP; 1 `Store.Client` hatch in
  Redis).
- Local multi-repo development adds a `replace` line per nested module a service imports (also handled automatically
  by `fleet-sdk-check.sh`); published releases tag each nested module under semantic versioning (for example
  `drivers/amqp/v1.0.0`).

## Alternatives considered

- **Place `go.mod` under existing `platform/*` paths:** avoids import rewrites in services, but leaves longer module
  paths and mixes driver modules inside the `platform/` tree.
- **Split PostgreSQL into `drivers/postgres`:** forces `examples/quickstart` and 18+ services to wire an extra module
  for the baseline database every profile enables by default.
- **Split `profile.DX()` out of core:** touches 24 services even though `profile.DX()` adds zero third-party
  dependencies beyond core.
