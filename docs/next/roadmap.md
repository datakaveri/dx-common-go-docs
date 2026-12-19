---
title: Roadmap
description: The phases that take dx-common-go from two generations of packages to one sealed v1 SDK.
---

# Roadmap

:::caution[Next-gen SDK: in development on `dev-next`]
This page describes dx-common-go's `dev-next` branch, not `dev`. Services on `dev` still use the APIs in the rest of
this site. See [Next-gen SDK](index.md) for what `dev-next` is and how to build against it.
:::

Every phase lands on `dev-next` through feature branches cut from it; `dev` is merged into `dev-next` regularly so
it never falls behind. `dev-next` is promoted to `dev` (and v0.3.0 tagged) when the fleet is ready for it, not phase by
phase. A phase is finished when its exit
criterion holds, not when its tasks are ticked.

~~~mermaid
flowchart LR
  P0["0 · Governance<br/>ADRs, versions, changelog"] --> P1["1 · Logging → slog<br/>v0.3.0"]
  P1 --> P2["2 · Enforcement kit<br/>v0.4"]
  P2 --> P3["3 · Seal the API, profiles<br/>v0.5"]
  P3 --> P4["4 · Fill the gaps<br/>v0.6"]
  P4 --> P5["5 · Fleet migration<br/>v0.7"]
  P5 --> P6["6 · Delete, split modules<br/>v1.0.0"]
  P1 -. pilot possible .-> P7["7 · p3dx adoption"]
  P6 --> P7
~~~

| Phase | Scope | Exit criterion | Tag |
|---|---|---|---|
| **0 Governance** | [ADR-0001](decisions/0001-slog-logging-api.md), [ADR-0002](decisions/0002-semver-distribution.md); one Go version across `go.mod`, CI and docs; `CHANGELOG.md`. | The documents agree with each other and with the code. | — |
| **1 Logging → slog** | `platform/observability/log`; the zap bridge; every SDK internal on slog; dx-user-go migrated and lint-locked. | dx-user-go imports no zap; every service builds and passes its tests unchanged. | v0.3.0 |
| **2 Enforcement kit** | A shared lint configuration for services (driver bans, `sloglint`, `forbidigo` on `fmt.Print*` and `os.Getenv`); analyzers for rules lint cannot express; `apidiff` in CI. | dx-user-go lints with the kit, its unmigrated files on a ratchet list; every other service is measured by `fleet-check --lint` and adopts the kit in Phase 5 (scope decided 2026-12-10). | v0.4 |
| **3 Seal the API, profiles** | Remove the driver types that leak through public signatures; move drivers under `internal/`; bootstrap owns every remaining dependency (events, cache, storage, search, identity) through [the stack](stack.md); interfaces for object storage and search. Move conventions into **profiles** ([principle 9](principles.md#9-mechanism-in-the-core-conventions-in-profiles)): a DX profile with today's behaviour byte for byte, and a plain profile (plain JSON, RFC 9457 errors, a generic OpenID Connect authenticator). A "plain API on Postgres" quick-start. | `go doc` of every public package shows no third-party type outside the named escape hatches; a service on the plain profile never sees a URN or a DX type; DX services are unchanged. | v0.5 |
| **4 Fill the gaps** | A platform home for everything that still forces legacy use: metrics, migrations, the consumer runner, gRPC client, email, auditing, scheduling (storage and search moved to Phase 3). | No `platform/` package imports a legacy package. | v0.6 |
| **5 Fleet migration** | Every service in waves: core services first; dx-gateway-go off gin; the SADx services onto bootstrap. Delete the zap bridge after the last one. | `fleet-check` reports no legacy imports and no zap. | v0.7 |
| **6 Delete and split modules** | Delete the legacy tree, Gin, and Zap bridge; consolidate `grpc/*pb` into `apis/`; split heavy drivers (`drivers/{s3,elastic,amqp,redis}`), `dxtest`, and `platform/profile/dxappid` into nested Go modules while keeping PostgreSQL in core ([ADR-0007](decisions/0007-nested-driver-modules.md)). | All 26 `dev-next` services and all 10 SDK modules build, vet, and pass tests; `examples/quickstart/go.mod` lists only core dependencies. | **v1.0.0** |
| **7 p3dx adoption** | p3dx_gov_layer onto Go 1.26, bootstrap, slog, config, http (its `{status,error,message}` envelope kept as an option), errors, sql, events, `/healthz`; p3dx's own profile, built from `plain` in p3dx's code. | p3dx on v1; the standard `log` package gone from it. | — |

## Phase 1 status

| Item | State |
|---|---|
| `platform/observability/log`, `logtest` | Done. Golden tests against the old zap output, `testing/slogtest` conformance, race tests. |
| Bridge (`logging.Compat`, `ToSlog`, `ToZap`, `AsZap`) | Done. A zap logger passed in still receives its lines, through the pipeline. |
| SDK internals | Done for `platform/`. The legacy packages keep zap internally until Phase 6; given no logger, they now log to the platform logger instead of dropping lines. |
| Lint | Done. `depguard` zap ratchet (36 files), standard `log` banned, `sloglint`. |
| Fleet | All 20 services build, vet and test unchanged against the branch. |
| dx-user-go | Done on `refactor/slog-logging`: no zap import, lint-locked, booted and checked. |
| Docs | This site, go-learning, and the cdpg-claude architecture records. |

Why the legacy packages keep zap inside: they are deleted in Phase 6, so moving their internals would be work thrown
away. What matters for services (nil means the platform logger, and their constructors accept a `*slog.Logger`) is
done.

## Phase 2 status

The [enforcement kit](enforcement-kit.md) is built on `dev-next` ([ADR-0003](decisions/0003-enforcement-kit.md)).
Scope decided on 2026-12-10: the kit, `dxvet` and `apidiff` in the SDK, the kit adopted by dx-user-go, and the other
services **measured, not gated**; each adopts the kit when it migrates in Phase 5.

| Item | State |
|---|---|
| Lint kit (`dx lint config`) | Done. Seven `depguard` lists, `sloglint`, `forbidigo` on `fmt.Print*` and `os.Getenv`; ratchet block; `-check` for CI. |
| `dxvet` (`vet/` module, `dx vet`) | Done. `sqlpaging`, `ownserver`; `//dxvet:allow` with a required reason, stale directives reported. |
| `apidiff` in CI | Done. Fails on incompatible changes without a `CHANGELOG.md` change. |
| `fleet-check.sh --lint` | Done. Report only. |
| dx-user-go | Done: lints with the kit, CI checks drift and runs `dxvet`. 3 ratchet entries, 4 `//dxvet:allow`. |
| Other 19 services | Measured (below). No change to any of them. |

Fleet report, 2026-12-10, the 19 other services' local `dev` checkouts linted with the bare kit (counts are
findings, mostly one per import line):

| Rule | Findings | Services |
|---|---|---|
| `one-way-to-log` (zap, std `log`, …) | 196 | 19 |
| `forbidigo` (`os.Getenv`, `fmt.Print*`) | 33 | 6 |
| `one-way-to-serve-http` (gin, chi) | 15 | 6 |
| `sqlpaging` (dxvet) | 14 | 4 |
| `one-way-to-message` (amqp091) | 13 | 8 |
| `one-way-to-sql` (pgx) | 4 | 3 |
| `one-way-to-cache`, `one-way-to-handle-tokens`, `ownserver` | 2 each | 1–2 |
| `one-way-to-configure` (viper, godotenv), `sloglint` | 0 | 0 |

Found while measuring: bootstrap has no TLS listener, so the dataplane proxy's mutual-TLS server has no SDK home yet
(a Phase 4 gap).

## Phase 3 status

Phase 3 is built as two feature branches: seal the API, then [the stack](stack.md), which combines profiles,
bootstrap owning every dependency (with the shutdown and startup-stage work decided on 2026-12-11) and the
[quick start](quickstart.md).

| Item | State |
|---|---|
| Seal the API | Done on `dev-next`. The [public API](public-api.md) under `platform/` shows third-party types only in four named escape hatches and in deprecated symbols, checked in CI by `apiguard` against `api-escape-hatches.txt`. Leaks fixed: the SQL port's tracer option, the logging package's gRPC helper, the OpenAPI manifest compiler, the rate-limit metric. |
| Profiles (DX, plain), the stack | Done on `dev-next` ([ADR-0004](decisions/0004-stack.md)): kinds, drivers and profiles; `config.yaml` decides what runs; [response styles](response-styles.md) `dx`, `plain`, `envelope`. |
| Bootstrap owns database, events, cache, storage, search, identity; ordered startup; one shutdown budget | Done on `dev-next`: components start in dependency order, each in readiness, closed in reverse; one shutdown time limit with a drain delay; gRPC drains beside HTTP. |
| Object storage and search interfaces | Done on `dev-next` (moved from Phase 4), each with an in-memory version and a shared test suite. |
| "Plain API on Postgres" quick-start | Written: [Quick start](quickstart.md), and `examples/quickstart`. |
| Default profile | Decided: none. A service names its profile; one without a profile runs exactly as before. |

Moving the driver packages under `internal/` waits for Phase 5: some services still import them directly. Until
then, bootstrap building them (this phase) and the kit's import rules keep new code off them.

## Phase 4 status

Phase 4 was built as four feature branches, in the owner's order (2026-12-14): cut the platform's own legacy
imports, the event consumer runner, outgoing calls (gRPC, e-mail, auditing), then operations (metrics, migrations,
scheduling, the TLS listener). [Where the legacy packages went](platform-homes.md) maps each old import to its new
home.

| Item | State |
|---|---|
| Exit criterion: no `platform/` package imports a legacy package | Met on `dev-next`. The legacy packages `platform/` was built on moved into `internal/`; their old paths forward. |
| Metrics, migrations | Done: `platform/observability/metrics`, `platform/database/migrate`. |
| Consumer runner | Done: `events.Subscribe` with `Queue`, `Bind`, `From`; existing message formats carried unchanged ([ADR-0005](decisions/0005-existing-message-contracts.md)). |
| gRPC client, e-mail, auditing | Done: `platform/grpc/client`, `platform/email`, `platform/audit`, each tested against the old package for the same bytes on the wire. |
| Scheduling | Done: `platform/schedule`, with a PostgreSQL lock from `App.Transactions()`. |
| TLS listener | Done: `server.tls` in bootstrap (HTTPS, mutual TLS, certificate reload). |
| Fleet | All services build and pass their tests against the branch unchanged. The 18 that used `metrics`, `mtls` or `trust` import the new paths on their `dev-next` branches. |

Some legacy packages still have no platform home: OpenAPI validation, the list-endpoint parser, gin-era HTTP
middleware, the cache packages, the Elasticsearch query builders and fine-grained authorization. They are added in
Phase 5, together with the services that use them.

## Phase 5 status

Phase 5 moves the services onto the platform, in waves. Started 2026-12-14:

| Item | State |
|---|---|
| Same-API import moves | Done: the 24 services that used `metrics`, `mtls` or `trust` import `platform/observability/metrics`, `platform/security/mtls` and `platform/security/trust` on their `dev-next` branches. Six of those branches (dx-dataplane-rs-go and the five services added on 2026-12-15) are waiting for someone with push access to those repositories. |
| dx-user-go list endpoints | Done: every list endpoint is on `platform/filter`, `platform/paging` and `dxsql`, with no request that worked before turned into an error ([ADR-0006](decisions/0006-existing-list-contracts.md), [how](list-endpoints.md)). Each move has a parity test against the legacy code. |
| SDK additions for it | Done: `filter.Spec.Alias`, `Spec.Allow`, `filter.Request.Without`, `dxsql.OrderBy` (all additions; every service still builds and passes its tests). |
| Logging in the other services (zap → slog) | Done across all 26 services: zero `go.uber.org/zap` imports remain on any service's `dev-next` branch. |
| Core services fully off the legacy packages (smallest first) | Done (2026-12-18): all 20 core, data plane, dashboard, and agent services are off legacy production packages on `dev-next` (`dx-user-go` plus 19 services below; 6 local-only `dev-next` branches await repository push access). See [Core services migrated off the legacy packages](#core-services-migrated-off-the-legacy-packages) below. |
| dx-gateway-go off gin; the SADx services onto bootstrap | Done (2026-12-18): `dx-gateway-go` and all 5 Federated SADx services (`dx-dataplane-proxy-go`, `dx-trust-anchor-go`, `dx-officer-app-backend-go`, `dx-trust-store-go`, `dx-sadx-adaptor-go`) are off gin, zap, and legacy packages onto `platform/bootstrap` and `platform/http`. See [Gateway and SADx services migrated off gin and legacy packages](#gateway-and-sadx-services-migrated-off-gin-and-legacy-packages) below. |
| Delegated callers and queue/profile additions | Done: `identity.Delegation` keeps `Delegator`, `Agent` and `Delegatee` as the credential stated them; `platform/grpc.ForwardSubject` and `platform/http.ForwardSubject` pass a caller on with its delegation in the exact headers `transport/headers.Project` sent (parity-tested across 124,416 combinations); `queue.MessageTTL` sets `x-message-ttl`; `profile.DXAuth.OptionalAuthenticator` exposes the `dx` caller check in optional mode ([where they went](platform-homes.md#still-without-a-platform-home)). |
| Platform home for OpenAPI | Done: [`platform/http/openapi`](openapi.md). The router serves the document and checks requests; a refusal has the same bytes as before (parity-tested). dx-user-go uses it and no longer imports the OpenAPI library or the legacy `openapi` package. |
| Platform homes for authorization (`auth/fga`) | Done: `platform/authz/policy` (the policy message) and `platform/authz/check` (`/v1/check`; its client deprecated in favour of AuthZEN), parity-tested against `auth/fga` ([where it went](platform-homes.md#still-without-a-platform-home)). |
| Platform home for the Elasticsearch packages | Done: `platform/search/elastic/{client,query,repository,mapping,indexing}`, for what the engine-neutral `platform/search` cannot express. The old paths forward; the client logs through `log/slog` ([where it went](platform-homes.md#still-without-a-platform-home)). |
| Platform homes for HTTP middleware, health and the HTTP server | Done: `platform/http/conditional` (ETags and 304s, parity-tested); everything else in `middleware`, `health` and `httpserver` already had a home in the router, `platform/observability/health` and bootstrap ([where it went](platform-homes.md#still-without-a-platform-home)). |
| Platform home for Redis (`cache`, `database/redis`) | Done: no new code; `platform/cache` already covered both. Parity-tested on a real Redis and in memory ([where it went](platform-homes.md#still-without-a-platform-home)). |
| Platform homes for the message envelope and S3 credentials (`crypto/envelope`, `storage/s3/sts`) | Done: moved without change to `platform/security/envelope` and `platform/storage/s3/sts`; the old paths forward ([where they went](platform-homes.md#still-without-a-platform-home)). |
| Platform home for the DX role and scope names (`auth/authorization`) | Done: `platform/profile/dxaccess`, on the DX-profile side, with the same strings; the old path forwards. Its role middleware was not carried (no service used it) ([where it went](platform-homes.md#still-without-a-platform-home)). |
| Platform home for application credentials (`auth/appid`) | Done: `platform/profile/dxappid`; its revocation listener runs on `platform/events` (new: broadcast subscriptions), parity-tested on a real RabbitMQ ([where it went](platform-homes.md#still-without-a-platform-home)). |
| `platform/storage/s3` delimiter listing and multipart uploads | Done: `ListLevel` (one folder level at a time grouped by a delimiter), the multipart upload lifecycle (`InitiateMultipartUpload`, `UploadPart`, `PresignUploadPart`, `CompleteMultipartUpload`, `AbortMultipartUpload`, `ListMultipartUploads`, for uploading large objects in parts and assembling them), and consistent `storage.ErrNotFound` wrapping across operations (zero cloud-provider SDK types in public signatures) ([where it went](platform-homes.md#still-without-a-platform-home)). |
| Gateway edge helpers, AMQP exchange sentinels, and gRPC server identity | Done: `httpx.StripSubjectHeaders`, `httpx.HeaderAttestation`, `httpx.RequestID`, and `platform/http/middleware.BearerJWT` for ingress edges outside `httpx.NewRouter`; `amqp.ErrExchangeNotFound` and `amqp.ErrNotConnected` on `platform/events/amqp` (AMQP is the Advanced Message Queuing Protocol used by RabbitMQ); and `identity.Subject` propagation in `platform/grpc/server`'s `subjectInterceptor` ([where they went](platform-homes.md#still-without-a-platform-home)). |

### Core services migrated off the legacy packages

- **dx-registry-go** (`dev-next`): logs through `log/slog`, checks requests with `platform/http/openapi`, runs on the `dx` profile for its database
  and caller check, and lints with the enforcement kit with nothing on its ratchet. Only the test helper `dxtest/containers` is left (Phase 6). Its
  answers did not change: a recorded test of 70 router answers, a recorded set of 21 validation messages, and a comparison of 28 real HTTP requests
  between the old and new binaries all match.
- **dx-notification-go** (`dev-next`): its email consumer runs on the new `platform/events/amqp/queue` (its queue names and retry headers are an
  existing contract, which `events.Bus` would change), its message types come from `platform/email`, and it logs through `log/slog`; it imports no
  legacy package, not even in tests. Same behaviour: a recording of 63 messages through the handler, and the old and new binaries on a real RabbitMQ
  and SMTP server, sending the same mail and dead letters.
- **dx-credits-go** (`dev-next`): logs through `log/slog`, sends its e-mails through `platform/email`, checks request bodies with
  `platform/http/openapi`, runs on the `dx` profile, and reads its report query with its own parser (`platform/filter` words some refusals
  differently, so it was not used). Only `grpc/creditspb` is left in its code (Phase 6). Same behaviour: 185 recorded router answers, 36 recorded
  validation messages, 86 report queries read the same way by the old and new parser, and the old and new binaries giving the same answers, messages
  and rows.
- **dx-audit-go** (`dev-next`): its audit consumer runs on `platform/events/amqp/queue` with the same queue setup, its record type comes from
  `platform/audit`, its catalogue client from `platform/grpc/client`, and it runs on the `dx` profile. Only `grpc/cataloguepb` and the test helper
  are left (Phase 6). Same behaviour: 96 recorded router answers, 32 recorded messages, and the old and new binaries storing the same rows and dead
  letters.
- **dx-subscription-go** (`dev-next`): logging, `/v1/check`, the catalogue client, API docs, migrations, the `dx` profile, and delegated callers
  (`identity.Subject` and `platform/grpc.ForwardSubject`) all moved; only `grpc/cataloguepb` and `dxtest/containers` remain (Phase 6). All recorded
  answers across its three access-check modes (including gateway-path delegated callers) match.
- **dx-authz-go** (`dev-next`): logs through `log/slog`, takes check/policy contracts from `platform/authz`, role names from
  `platform/profile/dxaccess`, catalogue calls from `platform/grpc/client`, HTTP subject forwarding from `platform/http.ForwardSubject`, policy
  consumption from `platform/events/amqp/queue` (with `queue.MessageTTL`), API docs from `platform/http/openapi`, runs on the `dx` profile
  (`DXAuth.OptionalAuthenticator`), and lints with the enforcement kit with an empty ratchet; only `grpc/cataloguepb` and `dxtest/*` remain
  (Phase 6).
- **dx-consent-go** (`dev-next`): logs through `log/slog`, migrates through `platform/database/migrate`, audits through `platform/audit` and
  `platform/events/amqp/queue`, serves API docs with `platform/http/openapi`, mirrors `JWTConfig` locally to drop `auth/jwt`, drops direct `pgx` from
  `testdb`, and lints with the enforcement kit (ratcheted `golang-jwt` entries for multi-issuer routing and DPDP consent-artefact signing); only
  `dxtest/*` remains in tests (Phase 6).
- **dx-dataplane-ogc-go** (`dev-next`): logs through `log/slog`, jobs through `platform/events/amqp/queue`, auditing through `platform/audit`,
  catalogue gRPC through `platform/grpc/client`, tile caching through `platform/cache`, conditional GETs through `platform/http/conditional`, OGC
  content negotiation owned locally, coverage presigning through `platform/storage/s3`, OpenAPI through `platform/http/openapi`, errors through
  `platform/errors`, server on the `dx` profile, worker on `platform/bootstrap`, and lints with the enforcement kit with an empty ratchet; only
  `grpc/cataloguepb` and one test-only `auth` helper remain (Phase 6).
- **dx-acl-go** (`dev-next`): logs through `log/slog`, audits through `platform/audit`, takes role constants from `platform/profile/dxaccess` and
  policy events from `platform/authz/policy`, sends template mail through `platform/email` and request mail as raw messages on `events.Bus`, publishes
  policy events through `platform/events/amqp` (`!bus.Connected()` readiness check), schedules tasks with `platform/schedule` (`WithSingleton`), calls
  catalogue and departments via `platform/grpc/client` (`ForwardSubject` on catalogue) and consent via `platform/http.ForwardSubject`, checks OpenAPI
  specs via `platform/http/openapi`, handles errors via `platform/errors` while keeping its custom Uniform Resource Name (URN) prefix, runs on
  `profile.DX()`, and lints with the enforcement kit with an empty ratchet; leftovers are `grpc/cataloguepb`, `grpc/userpb`, `dxtest/containers`
  (Phase 6), and the legacy outbox drain (the table-backed pending-message forwarder, `messaging/outbox`) kept until staging and production legacy
  outbox tables are confirmed empty.
- **dx-files-connect-api-go** (`dev-next`): logs through `log/slog`, accesses object storage through `platform/storage/s3` (using the new
  delimiter-based folder-level listing, multipart upload lifecycle for uploading objects in parts, and `storage.ErrNotFound` mapping) and short-lived
  credentials through `platform/storage/s3/sts`, takes roles from `platform/profile/dxaccess`, audits through `platform/audit`, sends e-mails via
  `platform/email`, processes jobs via `platform/events/amqp/queue` (same exchange, queue and binding without dead-letter arguments) and
  `amqpbus.Open`, schedules cleanup via `platform/schedule`, serves OpenAPI docs via `platform/http/openapi`, uses `platform/errors` and
  `profile.DX().Disable(stack.Database)` (keeping discrete PostgreSQL connection fields and `auth_enabled`/`jwt.cache_ttl` mapping, where JWT is
  JSON Web Token), and lints with the enforcement kit (ratcheted `internal/legacyqueue/redis*.go` for the Python worker Redis list and hash contract);
  only `dxtest/containers` remains (Phase 6).
- **dx-marketplace-go** (`dev-next`): logs through `log/slog`, handles errors through `platform/errors`, carries caller identity through
  `platform/security/identity`, calls upstream gRPC services through `platform/grpc/client` with `ForwardSubject`, runs `/v1/check` through
  `platform/authz/check`, schedules jobs through `platform/schedule` (`WithSingleton(app.Transactions())`), validates requests and serves API docs
  through `platform/http/openapi` (dropping direct `kin-openapi` and `chi`), migrates schemas through `platform/database/migrate`, publishes audit
  and e-mail messages through `platform/audit`, `platform/email`, and `platform/events/amqp` (using the new `ErrExchangeNotFound` and
  `ErrNotConnected` sentinels for startup exchange checks), runs on `profile.DX()` with a local `JWTConfig` mirror, and lints with the enforcement kit
  with an empty ratchet; only `grpc/userpb`, `grpc/cataloguepb`, and `apis/*` remain (Phase 6). Verified with 43 recorded HTTP responses, 10 AMQP
  e-mail payloads, 28 live PostgreSQL integration tests, and live old-vs-new binary comparisons.
- **dx-catalogue-go** (`dev-next`): logs through `log/slog`, moves all five Elasticsearch packages onto `platform/search/elastic/*`, schedules its
  outbox drain on `platform/schedule`, takes roles from `platform/profile/dxaccess` and authorization contracts from `platform/authz/{policy,check}`,
  publishes audit and e-mail messages through `platform/audit`, `platform/email`, and `platform/events/amqp`, dials delegation gRPC via
  `platform/grpc/client`, reads `identity.Subject` on both HTTP handlers and gRPC handlers (via the updated `platform/grpc/server`
  `subjectInterceptor`), validates requests and serves API docs via `platform/http/openapi` (dropping direct `kin-openapi`), moves errors onto
  `platform/errors`, runs on `profile.DX().Disable(stack.Database)` with `DXAuth.OptionalAuthenticator()`, and lints with the enforcement kit (one
  test-only ratchet entry for broker-enforced RabbitMQ permission checks); only `grpc/cataloguepb`, `grpc/userpb`, and `apis/catalogue/v1` remain
  (Phase 6). Verified with golden HTTP, gRPC, and validation recordings, live Elasticsearch 8 and RabbitMQ integration tests, and live old-vs-new HTTP
  (21/21) and gRPC (10/10) binary comparisons.
- **dx-community-layer-go** (`dev-next`): logs through `log/slog`, handles errors via `platform/errors`, moves roles and caller identity onto
  `platform/profile/dxaccess` and `platform/security/identity`, accesses object storage through `platform/storage/s3`, migrates both the discussion
  and challenge schemas through `platform/database/migrate` with `platform/database/sql` list and keyset queries, publishes audit and e-mail messages
  through `platform/audit`, `platform/email`, and `platform/events/amqp`, serves OpenAPI docs and request validation through `platform/http/openapi`
  (dropping direct `kin-openapi` and streaming raw uploads without buffering), runs on `profile.DX().Disable(stack.Database)`, and lints with the
  enforcement kit (one justified ratchet entry for atomic single-use Redis `GETDEL` upload tickets); zero non-`platform/` `dx-common-go` imports
  remain. Verified with 65 golden HTTP cases, live PostgreSQL 16, Redis 7, MinIO S3, and RabbitMQ 3.13 integration tests, and live old-vs-new binary
  comparisons.
- **dx-dataplane-rs-go** (`dev-next`, local only — awaiting repository push access): moves all Elasticsearch queries, client, and repository code onto
  `platform/search/elastic/*`, moves logging onto `log/slog`, errors onto `platform/errors`, auditing onto `platform/audit`, application-key
  revocation onto `platform/profile/dxappid`, catalogue gRPC onto `platform/grpc/client` with `identity.Subject`, OpenAPI and validation onto
  `platform/http/openapi` (dropping direct `kin-openapi`), runs on `profile.DX().Disable(stack.Database)`, and lints with the enforcement kit with an
  empty ratchet; only `grpc/cataloguepb` remains (Phase 6). Verified with 32 golden HTTP and NGSI-LD (Next Generation Service Interfaces for Linked
  Data) snapshots, live Elasticsearch 8.13 integration tests, and live old-vs-new binary comparisons.
- **dx-dashboard-go** (`dev-next`, local only — awaiting repository push access): logs through `log/slog`, takes roles from
  `platform/profile/dxaccess`, audit types from `platform/audit`, consumer metrics from `platform/observability/metrics`, gRPC clients from
  `platform/grpc/client`, queue consumers from `platform/events/amqp/queue`, OpenAPI docs and validation from `platform/http/openapi` (dropping direct
  `kin-openapi` and direct `pgx` imports), runs on `profile.DX()`, and lints with the enforcement kit (empty production ratchet; one dev-CLI ratchet
  for passive queue inspection); only `apis/{catalogue,user}/v1` and `dxtest/containers` remain (Phase 6). Verified with golden HTTP, consumer, and
  gRPC contracts, live PostgreSQL 16 and RabbitMQ 3.13 integration tests, and live old-vs-new binary comparisons.
- **dx-agent-runtime-go** (`dev-next`, local only — awaiting repository push access): logs through `log/slog`, consumes agent kill-switch events via
  `platform/events/amqp/queue`, moves errors onto `platform/errors`, carries caller identity and forwarding via `platform/security/identity` and
  `httpx.ForwardSubject`, mounts OpenAPI docs through `platform/http/openapi` (keeping `openapi.validate_requests: false` as before), runs on
  `profile.DX()` with `platform/database/migrate`, and lints with the enforcement kit (two justified Redis Streams/guardrail ratchet entries); only
  `dxtest/containers` remains (Phase 6). Verified with 53-step golden HTTP/SSE (Server-Sent Events) contracts, live PostgreSQL 16, Redis 7, and
  RabbitMQ 3.13 integration tests, and live old-vs-new binary comparisons.
- **dx-agent-registry-go** (`dev-next`, local only — awaiting repository push access): logs through `log/slog`, moves errors onto `platform/errors`,
  subject forwarding onto `httpx.ForwardSubject`, kill-switch publishing onto `platform/events/amqp`, singleton reconciliation scheduling onto
  `platform/schedule` with `WithSingleton(app.Transactions())` (dropping the `pgx` escape hatch), OpenAPI validation and docs onto
  `platform/http/openapi`, runs on `profile.DX()` with `platform/database/migrate`, and lints with the enforcement kit with an empty ratchet; only
  test-only `dxtest/{containers,keycloak}` remain (Phase 6). Verified with 67 golden HTTP and outbox contracts, live PostgreSQL 16 and RabbitMQ 3.13
  integration tests, and live old-vs-new binary comparisons.
- **dx-mcp-gateway-go** (`dev-next`, local only — awaiting repository push access): logs through `log/slog`, forwards subjects via
  `httpx.ForwardSubject`, publishes Human-in-the-Loop (HITL) approval audits and e-mails via `platform/audit` and `platform/email`, consumes broadcast
  revocations via `platform/events/amqp`, mounts OpenAPI docs via `platform/http/openapi` (keeping `openapi.validate_requests: false` as before),
  runs on `profile.DX().Disable(stack.Database)` with `platform/cache/redis`, and lints with the enforcement kit (one justified ratchet entry for
  optimistic Redis `WATCH`/`MULTI` approval locks); only test-only `dxtest/{containers,keycloak}` remain (Phase 6). Verified with golden HTTP, Model
  Context Protocol (MCP), ACL, audit, and e-mail contracts, live Redis 7 and RabbitMQ 3.13 integration tests, and live old-vs-new binary comparisons.
- **dx-user-action-go** (`dev-next`, local only — awaiting repository push access): logs through `log/slog`, moves roles onto
  `platform/profile/dxaccess`, OpenAPI validation, docs, and manifest checks onto `platform/http/openapi` (dropping direct `kin-openapi`), SQL error
  and query helpers onto `platform/errors` and `platform/database/sql`, runs on `profile.DX()`, and lints with the enforcement kit (one justified
  ratchet entry for PostgreSQL SQLSTATE exception formatting); only `dxtest/containers` remains (Phase 6). Verified with 82 golden HTTP cases, 21
  OpenAPI validation corpus cases, live PostgreSQL 16 integration tests across all four repository packages, and live old-vs-new binary comparisons.

### Gateway and SADx services migrated off gin and legacy packages

- **dx-gateway-go** (`dev-next`): replaces the gin router, `chi`, and legacy HTTP middleware with standard-library `net/http` and `platform/http`
  (`StripSubjectHeaders`, `HeaderAttestation`, `RequestID`, `RespondProblem`, and `middleware.BearerJWT`), moves application-key checks onto
  `platform/profile/dxappid`, moves `/v1/check` onto `platform/authz/check`, moves security-event publishing onto `platform/audit`, moves agent
  denylist mirroring, broadcast fan-out, and rate limiting onto `platform/cache/redis`, `platform/events/amqp`, and `platform/ratelimit`, compiles
  OpenAPI operation manifests through `manifest.FromOpenAPIData`, logs through `log/slog`, runs on `profile.DX().Disable(stack.Database).Disable(stack.Identity)`,
  and lints with the enforcement kit with an empty ratchet; only `grpc/appidpb` and test-only `dxtest/keycloak` remain (Phase 6). Verified with golden
  HTTP recordings, live Redis 7 and RabbitMQ 3 integration tests, and live old-vs-new binary comparisons over real Redis, RabbitMQ, RS256 JSON Web Key
  Set (JWKS) tokens, and `/v1/check`.
- **dx-dataplane-proxy-go** (`dev-next`): moves off gin, `httpserver`, `health`, `middleware`, `logging`, `errors`, `response`, and `auth/resolver`
  onto `platform/bootstrap` (`profile.DX().Disable(stack.Database)`), `platform/http` (`RouterSpec.Timeout` matching Java's 1000-second deadline, raw
  routes for the 8 Java routes, optional identity on `/verify`, pre-`RealIP` transport peer capture for audit IP addresses), `platform/http/openapi`,
  `platform/audit`, `platform/profile/dxappid`, `platform/grpc/client` with `ForwardSubject`, `platform/observability/log` (`log/slog`), and a local
  `amqp091` helper for request/reply remote procedure calls (RPC, ratcheted in the lint kit); its cross-border mutual-TLS listener (Transport Layer
  Security where both sides present a certificate) moves onto `platform/http` inside `app.Background`; only `grpc/cataloguepb` remains (Phase 6).
- **dx-trust-anchor-go** (`dev-next`): moves off gin, zap, `pgxpool`, and all legacy `dx-common-go` packages onto `net/http`, `platform/http`,
  `platform/http/openapi`, `platform/database/sql` (`dxsql.Repo`), `platform/config.Base` (inheriting native `server.tls` TLS/mTLS listener support),
  and `platform/bootstrap` (`profile.DX()`), adopting platform `/healthz/live` and `/healthz/ready` JSON bodies while keeping exact 200/503 PostgreSQL
  readiness semantics, and lints with the enforcement kit with an empty ratchet; zero non-`platform/` `dx-common-go` imports remain. Verified with 43
  golden HTTP and mTLS trust-bundle tests, live PostgreSQL 16 repository tests, and live old-vs-new binary comparisons.
- **dx-officer-app-backend-go** (`dev-next`): moves off gin, zap, and all legacy `dx-common-go` packages onto `net/http`, `platform/http`,
  `platform/http/openapi`, `platform/security/envelope` (encrypt-then-sign payload confidentiality), `platform/config.Base`, and `platform/bootstrap`
  (`profile.DX().Disable(stack.Database)`), adopting platform health JSON bodies while keeping exact 200/400/401 verify contracts, and lints with the
  enforcement kit with an empty ratchet; zero non-`platform/` `dx-common-go` imports remain. Verified with 24 golden HTTP cases, mTLS proxy client
  round-trip tests, and live old-vs-new binary comparisons.
- **dx-trust-store-go** (`dev-next`): moves off gin, `chi`, zap, and all legacy `dx-common-go` packages onto `net/http`, `platform/http`,
  `platform/config.Base`, and `platform/bootstrap` (`profile.DX().Disable(stack.Database).Disable(stack.Identity)`), supervising the anchor sync loop
  in `app.Background` and registering its `trust-anchor` readiness probe (503 unsynced, 200 synced) on `app.Probe`, and lints with the enforcement kit
  with an empty ratchet; zero non-`platform/` `dx-common-go` imports remain. Verified with 20 golden HTTP cases and live old-vs-new binary comparisons
  across unsynced and synced states.
- **dx-sadx-adaptor-go** (`dev-next`): moves off zap and all legacy `dx-common-go` packages onto `platform/bootstrap`
  (`profile.DX().Disable(stack.Database).Disable(stack.Identity)`), `platform/http` (`httpx.HandleRaw` keeping the Digital Proof of Entry JWKS JSON
  byte-for-byte identical), `platform/security/envelope`, `platform/config.Base`, and a self-contained `amqp091` RPC consumer/reply helper with
  reconnection (matching `dx-dataplane-proxy-go`, ratcheted in the lint kit alongside ES256 DPoE JWT signing); zero non-`platform/` `dx-common-go`
  imports remain. Verified with golden HTTP, DPoE, and AMQP wire tests, live RabbitMQ 3.13 RPC integration tests, and live old-vs-new binary
  comparisons.

### Phase 5 exit check and Phase 6 completion

All 26 DX Go services on `dev-next` completed Phase 5 with zero `gin`, zero `zap`, zero non-Phase-6 production legacy `dx-common-go` imports, and the
SDK enforcement kit (`.golangci.yml`) adopted (`sandbox-connect-api` is a standalone module that does not import `dx-common-go`).

## Phase 6 status

Phase 6 (legacy tree deletion and nested module split, [ADR-0007](decisions/0007-nested-driver-modules.md)) is **done on `dev-next`** (2026-12-19):

| Item | State |
|---|---|
| `origin/dev` syncs before deletion | Done: synced `dx-common-go` (PR #49 `apis/acl/v1` `AccessRequestService` + `platform/email` `Attachment` validation), `dx-acl-go` (PRs #29–#31), `dx-gateway-go` (PR #30), `dx-notification-go` (PR #14), and `dx-user-go` (PRs #40–#44), plus SDK fixes `platform/audit` delegation reading and `platform/http/openapi` `Rule.MinProps`/`MaxProps`. |
| Step 6A — Pre-deletion service cleanups | Done: moved `grpc/{appidpb,cataloguepb,creditspb,userpb}` unchanged into `apis/` (exact protobuf service/RPC wire contracts pinned in `apis/contract_test.go`); replaced test-only legacy parity imports in `dx-user-go` (12), `dx-credits-go` (3), and `dx-dataplane-ogc-go` (1) with self-contained platform contract tests; inlined `dx-acl-go`'s transitional R3 outbox drain into `dx-acl-go/internal/legacyoutbox` on `platform/database/sql` (retiring `dx-common-go/messaging/outbox` while keeping staging/prod safety net intact). Left the last 2 direct `kin-openapi` usages (`dx-dataplane-proxy-go` 5 prod files for Java 400 parity, `dx-user-go` 2 test files) untouched per owner decision. |
| Step 6B — Legacy tree, Gin, and Zap bridge deletion | Done on `dx-common-go` `dev-next`: deleted all 29 legacy top-level packages, `internal/logging`, `internal/logx`, `internal/errors.WriteGinError`, and all Phase 6 deprecated escape hatches (`App.Log`, `RouterSpec.Logger`, `Options.Log`, `Bus.WithLogger`, `NewShadow` zap param, `WithTracer`, `FromOpenAPI`, `NewStore`, `Collector`). Removed `go.uber.org/zap` and `github.com/gin-gonic/gin` from `go.mod`, replaced the `.golangci.yml` zap ratchet with a blanket `no-zap` rule, and trimmed `api-escape-hatches.txt` from 23 down to 14 permanent hatches. |
| Step 6C — Nested Go modules (`v1.0.0` Option 3 layout) | Done on `dx-common-go` `dev-next`: kept PostgreSQL (`pgx` + `golang-migrate`) in core; split `drivers/s3` (`s3`, `s3/sts`, `s3.MinIO`, `s3.S3`), `drivers/elastic` (`elastic/*`, `elastic.Elasticsearch`), `drivers/amqp` (`amqp`, `amqp/queue`, `amqp.RabbitMQ`, `audit.RegisterOpener`), `drivers/redis` (`redis`, `redis.Redis`), `platform/profile/dxappid`, and `dxtest` (plus `dxtest/integration/*`). Added standalone `examples/quickstart/go.mod` proving a plain JSON API on PostgreSQL requires **only** core `dx-common-go` with zero AWS, Elasticsearch, RabbitMQ, Redis, Testcontainers, Gin, Zap, or `apis` dependencies. |
| Fleet cutover (all 26/26 `dev-next` services) | Done: all 26 DX Go services migrated onto the split modules in 5 waves (plus `dx-consent-go` verified serially with `-p 1`) directly under `cdpg-claude/<service>` on `dev-next` (all 14 old `worktrees/svc-next/` checkouts removed). All 26 pass `GOWORK=off` `go build`, `go vet`, `go test -race -count=1`, `go mod tidy` (no-op), `golangci-lint`, `dx lint config -check`, `dx vet`, and `fleet-sdk-check.sh` (26/26 `ok`), plus live Docker integration spot-checks recorded in the shared test-evidence ledger. |

## Phase 7 status

Phase 7 (`p3dx_gov_layer` adoption — proving an external platform outside the DX stack adopts `dx-common-go` v1 cleanly without adding DX-specific
conventions to core) is **done on `dev-next`** (2026-12-19):

| Item | State |
|---|---|
| Branch & minimal module wiring | Done on `p3dx_gov_layer` `dev-next` (local only — awaiting repository push access, branched from `origin/main` PR #58): upgraded to Go 1.26, requiring only core `dx-common-go`, `drivers/amqp`, and `golang-jwt/jwt/v5` (for multi-realm proof-of-possession and hardware enclave attestation tokens). Zero AWS, Elasticsearch, Redis, Gin, Zap, or Testcontainers entries in `go.mod` or `go.sum`. |
| Custom external profile (`p3dx`) | Done in `internal/p3dxprofile`: composed from `profile.Plain().Named("p3dx")` with PostgreSQL required, `drivers/amqp.RabbitMQ` optional, `api: envelope` configured for P3DX's `{status, error, message}` contract (`SUCCESS` or `FAILED`), and `identity` (`keycloak`/`oidc`) available on opt-in while off by default so multi-realm JSON Web Key Set (JWKS) deployments boot when `KEYCLOAK_JWKS_URL` is unset. Zero changes needed in `dx-common-go`. |
| Configuration & zero `os.Getenv` | Done: moved onto `platform/config` embedding `config.Base`, mapping legacy `PORT`, `DB_*`, `RMQ_*`, and `DB_AUTO_MIGRATE` onto canonical SDK keys (defaulting `stack.events=off` when `RMQ_URL` is empty), dropping `godotenv` and every `os.Getenv` call across the repository. |
| PostgreSQL, migrations & RabbitMQ | Done: moved all SQL repositories onto `platform/database/sql` (`dxsql.DB` and `dxsql.Manager`, zero direct `pgx` imports), switched all 9 schema migrations (`0001`–`0009`) onto `platform/database/migrate` (`schema_migrations_p3dx`), and replaced `amqp091-go` per-publish dials with a persistent `drivers/amqp` `events.Bus` preserving exact raw JSON bytes and `MessageId`. |
| Bootstrap, HTTP router, identity & slog | Done: moved `cmd/server` onto `platform/bootstrap` (with `app.Background` supervising the VM session sweeper), replaced `chi` with `platform/http` (`httpx.NewRouter`, `httpx.Streaming()` on Server-Sent Events and large upload/download routes, and `identity.Subject` on request context), kept legacy `/health` and `/ready` unchanged alongside `/healthz/live` and `/healthz/ready`, and replaced every standard `log` call across all 46 files with structured `log/slog`. |
| Enforcement kit & static verification | Done: adopted `.golangci.yml` via `dx lint config -print` (minimal documented ratchet for multi-realm/attestation JWT helpers and pre-existing untouched `gosec` findings). Passes `go build`, `go vet`, `go test -race -count=1`, `golangci-lint run ./...` (0 issues), `dx lint config -check`, `dx vet ./...`, and `go mod tidy` (no-op). |
| Live Docker & boot A/B verification | Done: compiled untouched `origin/main` vs migrated `dev-next` side by side against live PostgreSQL 16 and RabbitMQ 3.13. All 20 live checks pass (0 failures): `TestListProjectsForUser`, `cmd/migrate` (`schema_migrations_p3dx` at version 9), `TestPublishLiveRabbitMQ`, `DX_BOOT_MODE=config-check`, 12/12 legacy HTTP A/B probes including live PostgreSQL write/read, expected 404 envelope improvement, `/healthz/live`, `/healthz/ready`, and clean `SIGTERM` exit 0. |

## Promotion and v1.0.0 release readiness checklist

All 7 roadmap phases are complete on `dev-next`. Execute these steps in order when the team is ready to promote `dev-next` to `dev` and publish
`v1.0.0` (do **not** run them until repository push access is sorted for the remaining local-only services and all teams sign off):

1. **Confirm repository push access for local-only `dev-next` branches.**
   - Six DX Go services currently hold completed, verified `dev-next` branches locally awaiting GitHub push permission: `dx-agent-registry-go`,
     `dx-agent-runtime-go`, `dx-dashboard-go`, `dx-dataplane-rs-go`, `dx-mcp-gateway-go`, and `dx-user-action-go`.
   - `p3dx_gov_layer` also holds its completed Phase 7 `dev-next` branch locally awaiting push permission.
2. **Run a final `origin/dev` → `dev-next` sync check.**
   - Fetch `origin` across `dx-common-go` and all 26 DX Go services (`git rev-list --count dev-next..origin/dev`); merge any late commits from
     `origin/dev` into `dev-next` (never rebase) and re-run `fleet-sdk-check.sh` to confirm 26/26 `ok`.
3. **Promote `dx-common-go` `dev-next` → `dev` and publish all 8 semantic-version `v1.0.0` module tags.**
   - Tag every published Go module in `dx-common-go` on the promoted `dev` commit (nested Go modules require their directory prefix in the git tag):
     - `v1.0.0` (core SDK + PostgreSQL)
     - `apis/v1.0.0` (shared gRPC/protobuf contracts)
     - `dxtest/v1.0.0` (container and integration test helpers)
     - `drivers/s3/v1.0.0` (S3 / MinIO driver)
     - `drivers/elastic/v1.0.0` (Elasticsearch driver)
     - `drivers/amqp/v1.0.0` (RabbitMQ driver)
     - `drivers/redis/v1.0.0` (Redis driver)
     - `platform/profile/dxappid/v1.0.0` (DX application-credential gRPC + AMQP revocation module)
4. **Switch services from local `replace` directives to tagged `v1.0.0` requires and promote service `dev-next` → `dev`.**
   - Once the 8 tags above are pushed and resolvable, drop local `replace` directives from each service's `go.mod`, pin `v1.0.0` on the modules each
     service imports (`go mod tidy`), verify `go test -race ./...`, and merge each service's `dev-next` into `dev` (and `p3dx_gov_layer` `dev-next`
     into `main` via pull request).
5. **Finalise documentation and orchestration records on promotion.**
   - Move the programme Architecture Decision Records (`ADR-16` through `ADR-22`) from `cdpg-claude/claude-docs/next-gen/` into
     `cdpg-claude/claude-docs/adr/`.
   - Promote `docs/next/` into the main documentation sections of this site, remove the "in development on `dev-next`" banners, and delete
     `DEV-NEXT.md` from `dx-common-go`.
