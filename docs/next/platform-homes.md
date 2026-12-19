---
title: Where the legacy packages went
description: Phase 4 gives every job that still needed a legacy package a home under platform/. This page maps each old import to its new one and says what a service has to change (today, nothing).
---

# Where the legacy packages went

:::caution[Next-gen SDK: in development on `dev-next`]
This page describes dx-common-go's `dev-next` branch, not `dev`. Services on `dev` still use the APIs in the rest of
this site. See [Next-gen SDK](index.md) for what `dev-next` is and how to build against it.
:::

dx-common-go has two generations of packages: the **legacy** tree (`metrics`, `scheduler`, `auditing`,
`grpc/client`, …, from before `platform/`) and **`platform/`**, the API services are meant to use. Until Phase 4,
some jobs could only be done with a legacy package, and `platform/` itself was built on some of them. Phase 4
([roadmap](roadmap.md)) ends both:

- **Every job has a platform home.** Metrics, migrations, event consumers, outgoing gRPC calls, e-mail, auditing,
  periodic jobs and an HTTPS listener are now in `platform/`.
- **`platform/` no longer imports anything from the legacy tree**, directly or indirectly. The legacy packages it
  was built on moved into `internal/` (a Go folder only the SDK itself may import).

**What a service has to change: nothing, today.** Every old import path still works. Where a package moved, its
old path keeps a small generated file, `forward.go`, that re-exports every name. A type is re-exported as an
*alias* (a second name for the same type, not a copy), so a value made with the old name can be passed to code
that uses the new one and back. The forwarding files are deleted in Phase 6, after every service has moved
([Phase 5](roadmap.md)).

## Same API, new path

For these, changing the import path is the whole migration. The 18 services that import `metrics`, `mtls` or `trust`
have done it on their `dev-next` branches.

| Old import | New import | Note |
|---|---|---|
| `metrics` | `platform/observability/metrics` | Services call only `Handler()`, which both packages have; both serve the same registry. The new package adds `NewCounter`, `NewGauge`, `NewHistogram`. |
| `mtls` | `platform/security/mtls` | Moved unchanged; the old path forwards. |
| `trust` | `platform/security/trust` | Moved unchanged; the old path forwards. |
| `scheduler` | `platform/schedule` | Moved; the old path forwards. The new `WithSingleton` also accepts any `Locker` (below). |

## New home, new shape

These have a platform version whose API is smaller or different. Each was tested against the old package to show
it sends the same bytes.

| Old package | Platform home | What changes for the caller |
|---|---|---|
| `database/postgres/migrate` | `platform/database/migrate` | `Run(ctx, cfg, fsys, dir, logger)` takes a context and a `*slog.Logger`. Services that set `bootstrap.Spec.Migrations` change nothing. |
| `messaging` consumers | `platform/events`: `events.Subscribe` with `Queue`, `Bind`, `From` | A consumer attaches to an existing queue and exchange instead of the `<group>.<topic>` queue. See [Existing message contracts](decisions/0005-existing-message-contracts.md). |
| `messaging/rabbitmq`, for a consumer that owns its queue | `platform/events/amqp/queue` | `NewConsumer` with an ordered `Topology` (`Exchange`, `Queue(name, DeadLetterTo(x))`, `Bind`), a handler that gets a `Delivery` (body, ids, headers) and returns `Ack`, `Requeue` or `DeadLetter`; `NewPublisher` with headers; `Broker` for the `databroker` block. No driver type in the API, so the service does not import the driver. For queues whose names and headers are already a contract (dx-notification-go's email queue); every other consumer uses `events.Subscribe`. Tested on a real RabbitMQ: the topology is the same on the broker as the hand-written driver calls. |
| `grpc/client` | `platform/grpc/client` | `Dial(cfg, opts...)`; `WithWorkload(signer, audience)` adds this service's workload credential to every call; the caller's request id travels as `x-request-id`. Same config keys. `platform/grpc.WithSubject(ctx, subject)` names the end user a call is made for. |
| `notify/email` | `platform/email` | `email.New(cfg, bus, source, log)`; `Send`/`SendAsync` for messages, `SendTemplate` for the control plane's template requests. Same exchange, routing key, body and message id. |
| `auditing` | `platform/audit` | `Record`, `Middleware`, `SetAction`, `Publisher`. Same JSON record, including the field spellings the audit consumer expects. |
| `scheduler` with `WithSingleton(pool)` | `platform/schedule` with `WithSingleton(app.Transactions())` | Any `Locker`. The PostgreSQL lock uses the same key, so old and new replicas still exclude each other during a rolling deploy. |
| Prometheus, directly | `platform/observability/metrics` | `Handler()`, `NewCounter`, `NewGauge`, `NewHistogram`: a service records its own metrics without importing Prometheus. |
| hand-built `http.Server` with TLS | bootstrap's `server.tls` block | `cert_file`, `key_file`, `client_ca_file`, `min_version` in `config.yaml`. With `client_ca_file`, a client certificate is required (mutual TLS). A rotated certificate is read again without a restart. |

## Moved inside the SDK

`platform/` was built on these. They moved into `internal/` and their old paths forward, so they keep working for
services that import them. Their public replacements are the platform packages services already use (for example
`platform/errors` for `errors`, `platform/observability/log` for `logging`).

`auth`, `auth/jwt`, `auth/resolver`, `errors`, `logging`, `messaging/rabbitmq`, `resilience`, `observability`,
`transport/headers`, `transport/clientip`, `database/elasticsearch/client`, `storage/s3`, `grpc/authzpb`.
(`database/elasticsearch/client` moved again in Phase 5, to `platform/search/elastic/client`; see below.)

`apidiff` (the tool that lists public API changes) reports each moved type as "changed from T to internal/…T".
That is how it shows an alias. No name was removed and no function's parameters changed.

## Still without a platform home

Services still import these legacy packages, and `platform/` has no replacement yet. Phase 5 adds them as the
services that use them migrate:

- `request`, `response`, `database/postgres/query` (the list-endpoint parser and SQL builder). The platform's
  `filter` and `paging` packages cover the same ground, but not with the same query parameters. For example, the
  temporal end parameter is `endtime` in the old parser and `endTime` in the new one. Moving an endpoint therefore
  changes what clients may send, and is decided per service.
- `middleware`, `health`, `httpserver` (gin-era HTTP)
- `cache`, `database/redis`
- the Elasticsearch query builders

Since then, Phase 5 has added:

- [`platform/http/openapi`](openapi.md) for the legacy `openapi` package (serving an OpenAPI document and checking
  requests against it).
- [Aliases and allowed names](list-endpoints.md) in `platform/filter`, so list endpoints can leave `request`,
  `response` and `database/postgres/query` without changing what clients may send.
- Two homes for `auth/fga`. It was not a wrapper around an outside library but the contract of dx-authz-go, the
  service that answers "may this subject do this?", so it is split by what each part is:

  | Legacy `auth/fga` | Platform home | What it is |
  |---|---|---|
  | `PolicyRequest`, `SubjectType` | `platform/authz/policy`: `Request`, `SubjectType` | The body of the `policy.create` and `policy.delete` messages that grant or revoke one relationship. |
  | `CheckRequest`, `CheckResponse` | `platform/authz/check`: `Request`, `Response` | The contract of dx-authz-go's `POST /v1/check`. |
  | `Client`, `New`, `Config` | `platform/authz/check`: `Client`, `New`, `Config` (deprecated) | A client for `/v1/check`. Decisions go through `platform/authz/client` (AuthZEN); this client stays only while some callers still enforce through `/v1/check`. |
  | `CreatePolicy`, `DeletePolicy`, `ListPolicies`, `AddGroupMember`, `RemoveGroupMember` | none | They call endpoints dx-authz-go does not serve, and no service calls them. |

  A test compares the old and new types field by field, and sends the same check through both clients for eight
  kinds of answer: the same request goes out and the same decision is read.
- A home for the Elasticsearch packages, under `platform/search/elastic`. Start with
  [`platform/search`](stack.md): its `Query` (words, exact and range filters, sorting, paging) runs on Elasticsearch
  in production and in memory in tests, and the service never names the engine. The packages below are for what
  that `Query` cannot say, such as aggregations, geo filters, fuzzy matching, script updates and deep paging. Code
  that uses them is tied to Elasticsearch, on purpose.

  | Legacy package | Platform home | What it does |
  |---|---|---|
  | `database/elasticsearch/client` | `platform/search/elastic/client` | The connection, health check and raw request. |
  | `database/elasticsearch/query` | `platform/search/elastic/query` | Builds Elasticsearch queries as Go values. |
  | `database/elasticsearch/repository` | `platform/search/elastic/repository` | Runs queries and reads results into the service's types. |
  | `database/elasticsearch/mapping` | `platform/search/elastic/mapping` | Index layouts, aliases and versioned reindexing. |
  | `database/elasticsearch/indexing` | `platform/search/elastic/indexing` | Bulk writes, reindex, filling an index from a source. |

  The code moved unchanged and the old paths forward to it, so the same values work with both. Two things differ:
  the client's `Config.Logger` takes a `*slog.Logger` (no service set it), and `indexing.Worker` did not move. To
  run a sync every few minutes, register it as a `platform/schedule` job, which also gives it metrics and tracing.
- Homes for the gin-era HTTP packages `middleware`, `health` and `httpserver`. Only one part needed new code: the
  conditional-GET helpers, which answer a client that already has the current version of a response with
  304 Not Modified and no body. The rest already had a platform home, so a service maps its imports when it
  migrates:

  | Legacy | Platform home | Notes |
  |---|---|---|
  | `middleware.ETagFor`, `NotModified`, `Conditional` | `platform/http/conditional`: `ETag`, `NotModified`, `Middleware` | The same tags, so copies clients cached before the move still match. A handler that sets its own `ETag` keeps it in every case (the old middleware could replace it). `NotModifiedSince` was not carried over: no service called it. |
  | `httpserver.New`, `Start` | `bootstrap` | Bootstrap runs the HTTP server: timeouts, graceful shutdown, TLS. |
  | `health.NewHandler`, `Register`, the checkers | `platform/observability/health`: `Registry`, `Add`, `AddOptional`, `CheckerFunc` | Served at the same `/healthz/live` and `/healthz/ready`, with the same status codes. The JSON bodies differ; the deployment's probes and smoke tests read only the status. Database and other stack components register their own checks. |
  | `middleware.RequestID`, `Logger`, `StandardGin`, `StandardStack` | the router (`httpx.NewRouter`) | The router installs the same chain on every request: request id, request log, real IP, CORS, compression, panic recovery, timeout. |
  | `middleware.RequestIDFromCtx` | `httpx.RequestIDFrom` | |
  | `middleware.Wrap` (gin adapter) | none | gin leaves the fleet when dx-gateway-go and the SADx services migrate. |

  A test compares the old and new conditional-GET code on the same requests: the same tags, statuses and bodies,
  and the one deliberate difference above.
- A home for Redis (`cache`, `database/redis`). No new code was needed: `platform/cache` already covered both, so a
  service maps its imports when it migrates. Here `redis` is the old `database/redis` package and `rediscache` is
  `platform/cache/redis`:

  | Legacy | Platform home | Notes |
  |---|---|---|
  | `cache.Cache`, `cache.NewMemoryCache`, `redis.NewCache` | a `cache.Cache` from bootstrap (`app.Cache()`), or one built with `cache.New` over `cache.NewMemory()` or `rediscache.Open` | Bootstrap's cache puts the service name in front of every key, so a service that switches to it starts once with an empty cache. |
  | `cache.GetOrLoad(ctx, c, key, ttl, load)` | `cache.GetOrLoad(ctx, c.TTL(ttl), key, load)` | The same stored value under the same key, so old and new copies of a service share entries while a new version rolls out. When Redis is down, both call the loader instead of failing. |
  | `redis.NewClient`, `redis.Config` | `rediscache.Open`, `rediscache.Config` | The same config keys (`addr`, `password`, `db`, `pool_size`). `enable_tracing` is gone: tracing is always on, and records nothing until the service turns tracing on. |
  | `redis.Allow` (rate limit) | `rediscache.Store.Allow`, usually through `platform/ratelimit` | The same counter under the same key, and the same answers. One fix: a counter left without an expiry now gets one, where the old code blocked that key for good. Needs Redis 7 or later. |
  | `Client.Underlying()` | `Store.Client()` | The named way out to the Redis driver, for commands `platform/cache` does not have. |

  Tests run the old and new code side by side, on a real Redis and in memory: the same keys, stored values and
  rate-limit answers, the same behaviour with Redis down, and the one deliberate difference above.
- Three packages moved without change. Their public functions and types use only the Go standard library, so they
  belong in `platform/` as they are. The old paths forward, so changing the import path is the whole migration:

  | Old import | New import | Note |
  |---|---|---|
  | `crypto/envelope` | `platform/security/envelope` | Encrypt-then-sign envelope for payloads between two parties (P-256). Same token format: a token sealed through one path opens through the other. |
  | `storage/s3/sts` | `platform/storage/s3/sts` | Short-lived S3 credentials limited to a key prefix. Same policy and the same call to the credential service. |
  | `auth/authorization` (role and scope names, `RoleSet`, `ScopeSet`) | `platform/profile/dxaccess` | The DX role names (`cos_admin`, `org_admin`, …) and delegation scopes (`data-access`, …), which are the strings in DX tokens. They belong to the DX profile, not to the core. Same strings; a test pins each one. The old package's `ForRoles` and `ForScope` middleware did not move: routes are gated with `Route.Roles`, and no service called them. |

- A home for `auth/appid` (application credentials and delegations): `platform/profile/dxappid`, on the DX-profile
  side. The client, the two HTTP middlewares and the token source moved without change, so the 401 and 403 bodies
  and the calls to the verification service are the same; the old path forwards. The revocation listener, which
  drops a revoked app from every running copy's cache, was rebuilt on `platform/events` so the service no longer
  talks to RabbitMQ directly. It reads the same exchange with the same key, names its queues the same way and
  treats every message the same. A test runs the old and new listener side by side on a real RabbitMQ.

  Two additions to `platform/events` made that possible, and any service can use them:

  | Addition | What it does |
  |---|---|
  | `events.Broadcast()` | Every running copy of the service receives every message, each on a private queue that the broker removes when the copy stops. For news every copy must act on, like "drop this entry from your cache". A message sent while no copy is running is not kept. |
  | Subscriptions honour `skip_declare` | When the exchange belongs to another system, a subscription only checks that it exists and waits for it; it never creates it. |

- Delegated callers on the platform side (`platform/security/identity`, `platform/grpc`, `platform/http`), plus two
  helpers for services moving onto the platform:

  | Addition | What it does |
  |---|---|
  | `identity.Delegation` (`Delegator`, `Agent`, `Delegatee`) | Keeps each delegation claim exactly as the caller's credential stated it, even when one credential names several mechanisms (for example a delegation token that also names an agent). |
  | `platform/grpc.ForwardSubject`, `platform/http.ForwardSubject` | Passes the request's caller on to a neighbouring service with its delegation intact, in the exact metadata or headers that legacy `transport/headers.Project` sent (parity-tested across 124,416 combinations). `platform/grpc.WithSubject` stays unchanged and still refuses delegated callers. |
  | `queue.MessageTTL(d)` (`platform/events/amqp/queue`) | Sets a queue's message time-to-live (`x-message-ttl`) as a 32-bit integer when it fits (matching hand-written declarations such as dx-authz-go's 24-hour queue), or 64-bit for longer durations. |
  | `profile.DXAuth.OptionalAuthenticator()` | Exposes the `dx` identity component's caller check in optional mode (`middleware.Optional`), for services like a decision point that accept workload-only calls from other services while still refusing invalid credentials. |

- S3-specific additions in `platform/storage/s3` for services that list one folder level at a time or upload large objects in parts, keeping cloud-provider
  SDK types out of public signatures:

  | Addition | What it does |
  |---|---|
  | `ListLevel` | Lists one hierarchy level under a prefix (paginating internally): the objects directly beneath it (`Objects`) and the sub-prefixes grouped by a delimiter (`Prefixes`, defaulting to `/`). |
  | `InitiateMultipartUpload`, `UploadPart`, `CompleteMultipartUpload`, `AbortMultipartUpload`, `ListMultipartUploads` | Runs the full multipart upload lifecycle (starting an upload, sending numbered parts, assembling them into the final object, cancelling an unfinished upload, and listing in-progress uploads). |
  | `PresignUploadPart` | Creates a time-limited upload URL so a client can send one part directly to the store, signing against `PublicEndpoint` (the browser-facing host address) when configured. |
  | `storage.ErrNotFound` wrapping | Maps backend not-found errors ("no such key", "not found", "no such upload") across operations onto `storage.ErrNotFound` while preserving the original error in the chain for logs. |

- Edge-proxy helpers, RabbitMQ exchange-check sentinels, and gRPC server identity propagation added while migrating
  `dx-gateway-go`, `dx-marketplace-go`, and `dx-catalogue-go`:

  | Addition | What it does |
  |---|---|
  | `httpx.StripSubjectHeaders`, `httpx.HeaderAttestation`, `httpx.RequestID` (`platform/http`) | Exports the canonical header-stripping helper (preventing clients from spoofing `X-Subject-*`, `X-Agent-*`, or `X-Delegation-Id`), the Policy Decision Point signed attestation header constant (`X-Dx-Attestation`), and the correlation-ID middleware for ingress proxies that sit outside `httpx.NewRouter`. |
  | `middleware.BearerJWT` (`platform/http/middleware`) | Validates direct end-user Bearer JSON Web Tokens (JWTs) and publishes `identity.Subject` without trusting inbound `X-Subject-*` headers or installing a mandatory workload gate, preserving dev-mode synthetic user injection when `jwt.enabled` is false. |
  | `amqp.ErrExchangeNotFound`, `amqp.ErrNotConnected` (`platform/events/amqp`) | Re-exports the error sentinels returned by `Bus.CheckExchange` and `audit.Publisher.Check` so services confirming externally owned exchanges at startup can fail closed on a missing exchange while degrading when the broker is unreachable. |
  | `platform/grpc/server` `subjectInterceptor` | Publishes `identity.Subject` (mapped via `subjectmap.FromUser`) onto the gRPC request context alongside legacy `auth.DxUser`, matching HTTP `middleware.Resolve` so migrated gRPC handlers can read `identity.From(ctx)` directly. |

## Phase 6 module split (`v1.0.0` layout)

In Phase 6 ([ADR-0007](decisions/0007-nested-driver-modules.md)), the legacy top-level packages, Gin, and the Zap logging
bridge were deleted, and the heavy infrastructure drivers, shared gRPC contracts, and container test helpers were split
into independent nested Go modules:

| Former path | Phase 6 module & import path | Notes |
|---|---|---|
| `grpc/{appidpb,cataloguepb,creditspb,userpb}` | `github.com/datakaveri/dx-common-go/apis/{appidpb,cataloguepb,creditspb,userpb}` | Wire contracts moved unchanged; pinned in `apis/contract_test.go`. |
| `platform/storage/s3`, `platform/storage/s3/sts`, `platform/profile/s3driver` | `github.com/datakaveri/dx-common-go/drivers/s3` (`s3`, `s3/sts`, `s3.MinIO`, `s3.S3`) | Removes Amazon Web Services (AWS) SDK v2 from core. |
| `platform/search/elastic/*`, `platform/profile/elasticdriver` | `github.com/datakaveri/dx-common-go/drivers/elastic` (`elastic`, `elastic/{client,indexing,mapping,query,repository}`, `elastic.Elasticsearch`) | Removes `go-elasticsearch/v8` from core. |
| `platform/events/amqp`, `platform/events/amqp/queue`, `profile.RabbitMQ` | `github.com/datakaveri/dx-common-go/drivers/amqp` (`amqp`, `amqp/queue`, `amqp.RabbitMQ`) | Removes `amqp091-go` from core; registers itself with `platform/audit.RegisterOpener` in `init()` so `audit.Open` keeps working unchanged when `drivers/amqp` is imported. |
| `platform/cache/redis`, `platform/profile/redisdriver` | `github.com/datakaveri/dx-common-go/drivers/redis` (`redis`, `redis.Redis`) | Removes `go-redis/v9` and `redisotel` from core. |
| `platform/profile/dxappid` | `github.com/datakaveri/dx-common-go/platform/profile/dxappid` (nested module) | Same import path; isolated so core does not require `apis` or `drivers/amqp`. |
| `dxtest/{containers,keycloak,fixtures,coverage}` | `github.com/datakaveri/dx-common-go/dxtest` (nested module, plus `dxtest/integration/*`) | Same import paths; removes `testcontainers-go` and Docker libraries from core and every driver module. |
| `messaging/outbox` (`dx-acl-go` transitional drain) | Inlined in `dx-acl-go/internal/legacyoutbox` on `platform/database/sql` | Retires once staging/production old outbox tables are confirmed empty; `dx-common-go` is 100% legacy-free. |

## How it was checked

- `go list -deps ./platform/...` lists no legacy package, and core `dx-common-go/go.mod` plus `examples/quickstart/go.mod` carry zero AWS, Elasticsearch, RabbitMQ, Redis, Testcontainers, Gin, Zap, or `apis` dependencies.
- All 10 SDK modules (`.`, `apis`, `drivers/{s3,elastic,amqp,redis}`, `platform/profile/dxappid`, `dxtest`, `examples/quickstart`, `examples`) plus `vet/` build, vet, and pass race tests (`GOWORK=off`).
- `scripts/apiguard.sh` verifies zero unapproved third-party types across core `./platform/...` (13 permanent protocol/pgx hatches) and `./drivers/*` (0 in S3/Elastic/AMQP, 1 `Store.Client` in Redis).
- `fleet-sdk-check.sh` passes across all 26 migrated `dev-next` services (`dx-consent-go` run serially with `-p 1`).
