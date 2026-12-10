---
title: Enforcement kit
description: One lint configuration and one set of analyzers for every service, versioned with the SDK; ratchet lists for what is not migrated yet.
---

# Enforcement kit

:::caution[Next-gen SDK: in development on `dev-next`]
This page describes dx-common-go's `dev-next` branch, not `dev`. Services on `dev` still use the APIs in the rest of
this site. See [Next-gen SDK](index.md) for what `dev-next` is and how to build against it.
:::

"One way to do each thing" holds only if something checks it. The enforcement kit is that check: a lint
configuration and a set of analyzers that every service runs, shipped inside the SDK so that a service is held to the
rules of the SDK version it builds against. Why it is built this way is recorded in
[ADR-0003](decisions/0003-enforcement-kit.md).

It has three parts:

| Part | What it checks | How a service runs it |
|---|---|---|
| **Lint kit** | Which libraries a service may import, how it logs, how it reads configuration | `dx lint config` writes `.golangci.yml`; `golangci-lint run` |
| **dxvet** | Rules that need the code's types or shape, not just an import path | `dx vet ./...` |
| **apidiff** (SDK only) | Every change to the SDK's public API, so a breaking change is never released by accident | CI on every SDK pull request |

~~~mermaid
flowchart LR
  subgraph SDK["dx-common-go (one version)"]
    KIT["internal/lintkit/golangci.yml<br/>(embedded in cmd/dx)"]
    VET["vet/ module<br/>dxvet + analyzers"]
  end
  subgraph SVC["a service"]
    CFG[".golangci.yml<br/>kit + ratchet block"]
    CODE["service code"]
  end
  KIT -->|"dx lint config"| CFG
  CFG -->|"golangci-lint run"| CODE
  VET -->|"dx vet ./..."| CODE
~~~

## Lint kit

The kit is one golangci-lint configuration for every service. golangci-lint cannot extend a shared file, so the SDK
writes it into the service:

```bash
go run github.com/datakaveri/dx-common-go/cmd/dx lint config          # write or update .golangci.yml
go run github.com/datakaveri/dx-common-go/cmd/dx lint config -check   # in CI: fail if it differs
```

`go run` resolves `cmd/dx` through the service's own `require` (or `replace`) line, so the rules come from the SDK
version the service builds against. Upgrading the SDK and re-running `dx lint config` is how a service gets new
rules; `-check` in CI catches a file edited by hand or left behind by an upgrade.

### The rules

**One way to use each library.** A service reaches these libraries only through the SDK, so replacing one is an SDK
change and never a service change. `depguard` denies the direct import:

| Rule (depguard list) | Denied | The one way |
|---|---|---|
| `one-way-to-log` | `go.uber.org/zap`, the deprecated `dx-common-go/logging` bridge, logrus, zerolog, the standard `log` | `log/slog` to `app.Logger` ([Logging](logging.md)) |
| `one-way-to-serve-http` | gin, chi, gorilla/mux, echo | `platform/http`: `httpx.Handle`, `RouterSpec` |
| `one-way-to-sql` | pgx, lib/pq, sqlx, gorm | `platform/database/sql`: `DB`, `Tx`, `Repo[T]`; driver-specific work through the SDK's `platform/database/sql/pgx` |
| `one-way-to-message` | amqp091-go, streadway/amqp | `platform/events`: `events.Bus` |
| `one-way-to-cache` | go-redis | `platform/cache`: `Scope`, `NS`, `Mutex`, `Limiter` |
| `one-way-to-configure` | viper, godotenv, envconfig | `platform/config`, loaded by `bootstrap.Spec.Load` |
| `one-way-to-handle-tokens` | golang-jwt, jwx | the verified caller from `platform/security/identity`; service credentials from `platform/security/workload` |

**Logging style.** `sloglint` with the settings the SDK holds itself to: typed attributes only (`slog.String`,
`dxlog.Err`), a `*Context` method wherever a context is in scope (so the line carries `request_id` and `trace_id`), a
static lower-case message, `snake_case` keys.

**No side doors.** `forbidigo` forbids `fmt.Print*` (a service writes to its logger, not to stdout) and
`os.Getenv`, `os.LookupEnv`, `os.Environ` outside tests (configuration is a typed, documented field in the config
struct, validated at boot).

The rest is the fleet's existing quality bar: `gosec`, `bodyclose`, `rowserrcheck`, `contextcheck`, `misspell`
and golangci-lint's defaults.

### Ratchet: what is not migrated yet

A service rarely meets every rule on the day it adopts the kit. The files that still break a rule go in the
**ratchet block**, the only part of `.golangci.yml` a service edits. Each entry names one file and one rule, with
the reason:

```yaml
      # BEGIN dx-lint-ratchet
      # Mints the service's user tokens (ES256); the SDK has a verifier and a
      # workload issuer but no user-token issuer yet (Phase 4).
      - path: internal/token/issuer\.go
        linters: [depguard]
        text: github.com/golang-jwt/jwt
      # END dx-lint-ratchet
```

The list only shrinks. An entry leaves when its file is fixed, and a new file never joins it, so every new line of
code meets the kit from the start. `dx lint config` keeps the block when it rewrites the rest of the file.

## dxvet

Some rules cannot be written as "do not import X" or "do not call Y": they depend on what a string contains or on
which type a method belongs to. `dxvet` checks these with Go's analysis framework (`golang.org/x/tools/go/analysis`),
the same framework `go vet` is built on.

```bash
go run github.com/datakaveri/dx-common-go/cmd/dx vet ./...
```

`dx vet` builds `dxvet` from the SDK checkout the service builds against and runs it. Findings exit non-zero, so CI
fails.

### sqlpaging

Reports SQL paging written by hand in a Go string: `LIMIT` or `OFFSET` followed by a bind parameter or a format verb
(`LIMIT $2 OFFSET $3`, `LIMIT $%d`, `LIMIT ?`), or a literal ending in `LIMIT`/`OFFSET` with a value appended.

```go
// reported
rows, err := conn.Query(ctx,
    `SELECT `+cols+` FROM app_credentials WHERE user_id = $1 ORDER BY created_at LIMIT $2 OFFSET $3`,
    userID, q.Size, (q.Page-1)*q.Size)

// the one way: paging.Request in, paging.Page out
page, err := repo.Where(dxsql.Eq("user_id", userID)).Order(dxsql.Desc("created_at")).Paged(ctx, req)
```

Hand-written paging lets each service choose its own clamps, defaults and off-by-one rules for the
`paginationInfo` every client parses; `paging.Request` decides them in one place. A constant `LIMIT 1` is not paging and is not reported. To keep prose such as
`fmt.Errorf("over the limit %d")` out, the keyword must be upper case or the literal must also contain `SELECT`. Test
files and generated files (sqlc output) are skipped.

### ownserver

Reports a service starting its own server: `http.ListenAndServe`, `http.Serve` and their TLS forms, the same methods
on `*http.Server`, `net.Listen`, and `(*grpc.Server).Serve`. `bootstrap.Run` serves the handler returned by
`Spec.Wire` and the server returned by `Spec.GRPC`. A server the service starts itself has no readiness `503` while
it drains, no place in the shutdown order, and its listener stays open after bootstrap reports the process stopped.
Matching is by the function's full name, so a local type with a `ListenAndServe` method is not reported. Test files
are skipped.

Known gap: bootstrap has no TLS listener yet. A service that terminates TLS or mutual TLS itself (the dataplane
proxy's cross-border server) has no SDK home for it, so that call is an allowed exception until bootstrap gains one
([roadmap](roadmap.md), Phase 4).

### Exceptions

A known exception is a directive on the reported line or the line above it, with the reason:

```go
//dxvet:allow sqlpaging rows are read as to_jsonb, a shape dxsql Query does not scan; Phase 5
stmt := fmt.Sprintf(`SELECT to_jsonb(t) FROM asset_request t%s%s LIMIT $%d OFFSET $%d`, where, order, n+1, n+2)
```

A directive without a reason is reported, and so is a directive that no longer suppresses anything. That makes the
exceptions a ratchet too: when the code under a directive is fixed, the directive has to go in the same change.

## apidiff (SDK)

Every pull request into the SDK lists every change to its public API (`scripts/apidiff.sh`, using
`golang.org/x/exp/cmd/apidiff`), compared with the point where the branch forked. Before v1.0.0 a minor release may
change the API ([ADR-0002](decisions/0002-semver-distribution.md)), but then `CHANGELOG.md` must say what a service
has to do: incompatible changes without a `CHANGELOG.md` change fail CI. The report is in the job summary either
way.

apidiff is strict about what "incompatible" means. Replacing a `*zap.Logger` parameter with a type parameter that
also accepts one is reported as incompatible, although every existing caller still compiles. That is why the gate is
"say it in the changelog", not "never".

## Adopting the kit in a service

1. Build against the SDK version that has the kit (on `dev-next`: a `dev-next` checkout of dx-common-go beside the
   service).
2. Move the old `.golangci.yml` aside and run `dx lint config`.
3. Run `golangci-lint run ./...` (v2.15 or later) and `dx vet ./...`. Fix what is quick. Put the rest in the ratchet
   block or under `//dxvet:allow`, one entry per file and rule, each with its reason.
4. Add `dx lint config -check` and `dx vet ./...` to CI next to golangci-lint.

dx-user-go is the first service on the kit. It needed three ratchet entries (golang-jwt in the token issuer and its
test, pgx types in one integration test) and four `//dxvet:allow` lines (hand-written paging), and dropped pgx from
three repositories outright.

## Fleet report

`scripts/fleet-check.sh --lint` lints every service in the workspace with the bare kit (no ratchet) and runs
`dxvet`, compiling each against the SDK working tree through a throwaway `go.work`. It changes no service and gates
nothing; it shows how far each service is from the kit. The numbers on the [roadmap](roadmap.md#phase-2-status) are
from this report.
