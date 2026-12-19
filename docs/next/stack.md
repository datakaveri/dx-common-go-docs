---
title: "The stack: profiles and components"
description: An application says which kinds of infrastructure it needs; a profile supplies the defaults; config.yaml switches them. The SDK starts, checks and stops them.
---

# The stack: profiles and components

:::caution[Next-gen SDK: in development on `dev-next`]
This page describes dx-common-go's `dev-next` branch, not `dev`. Services on `dev` still use the APIs in the rest of
this site. See [Next-gen SDK](index.md) for what `dev-next` is and how to build against it.
:::

An application needs some infrastructure: a database, perhaps a cache, a message broker, file storage, a search
engine, a way to check who is calling. It should not have to know how to connect to each one, how to check that
each is healthy, or in which order to close them. With the stack, the application says *which kinds* it uses; the
SDK chooses *which product* provides each kind, from defaults that the configuration file can change.

Three words:

| Word | Meaning | Examples |
|---|---|---|
| **Component kind** | A kind of infrastructure an application can use. | `database`, `cache`, `events`, `storage`, `search`, `identity`, `api` |
| **Driver** | One product, or one implementation, that provides a kind. | `redis` or `memory` for the cache; `minio`, `s3` or `memory` for storage |
| **Profile** | A named set of drivers, and which ones are on by default. | `plain`, `dx`, or your own |

Logging (`log/slog`) and telemetry (OpenTelemetry) are always on. They are not components and need no switch.

## Pick a profile in code, switch components in config

The code names a profile once:

```go
bootstrap.Run(bootstrap.Spec[Config]{
	Name:    "orders",
	Profile: profile.Plain().With(redisdriver.Redis, s3driver.MinIO, elasticdriver.Elasticsearch, amqpdriver.RabbitMQ),
	Wire:    wire,
})
```

`With` adds the [opt-in drivers](#opt-in-drivers) this service may use: Redis, MinIO/S3, Elasticsearch and RabbitMQ
live in separate nested Go modules ([ADR-0007](decisions/0007-nested-driver-modules.md)), so a service downloads and
links only the ones it adds. A service that needs only PostgreSQL writes `profile.Plain()` alone.

The configuration file says what runs. The `stack:` block turns a kind on, off, or to another driver:

```yaml title="config.yaml"
stack:
  cache: redis            # or memory
  events: rabbitmq        # or memory
  storage: minio          # or s3, or memory
  search: elasticsearch   # or memory

redis:
  addr: localhost:6379
minio:
  endpoint: localhost:9000
  access_key_id: minioadmin
  secret_access_key: minioadmin
  bucket: orders
```

An environment variable `STACK_<KIND>` overrides the file, so the same binary can run with every component in
memory, for a test or a demo, without a change to the code:

```bash
STACK_CACHE=memory STACK_EVENTS=memory STACK_STORAGE=memory STACK_SEARCH=memory go run .
```

A kind can be made **optional**: if it fails to start, the application still starts, gets `nil` for it, and its
readiness does not depend on it.

```yaml
stack:
  cache: {use: redis, optional: true}
  search: off
```

## Use the components

`Wire` asks `app` for each kind. The values are interfaces: the code never names Redis, MinIO or Elasticsearch.

```go
Wire: func(ctx context.Context, app *bootstrap.App[Config]) (http.Handler, error) {
	repo := dxsql.NewRepo[order](app.Database(), dxsql.WithTable[order]("orders")) // dxsql.DB
	cache := app.Cache().Namespace("orders")                               // cache.Cache
	files := app.Storage()                                                 // storage.Store
	index := app.Search().Index("orders")                                  // search.Index
	bus := app.Events()                                                    // events.Bus
	…
	return httpx.NewRouter(httpx.RouterSpec{Base: "/api", App: app}, routes), nil
}
```

`RouterSpec{App: app}` gives the router the application's health checks, its login check (the `identity`
component) and its response style (the `api` component).

With the `dx` identity driver, the component's value is a `*profile.DXAuth`. Its `Authenticator()` is the check the
router uses; its `Workload()` is the workload verifier, for a gRPC server that must check callers the same way:

```go
verifier := bootstrap.Use[*profile.DXAuth](app, stack.Identity).Workload() // nil when enforcement is "off"
```

The `dx` driver refuses to start while `workload_verifier.enforcement` is unset: an unset value never means "off".

`app.DB` is the same database as `app.Database()`, but it is `nil` when the database is off, so a mistake shows
only at the first query. Prefer `app.Database()`, and `app.Transactions()` over `app.Tx` for the same reason.

If the code asks for a kind that is off, the application does not start, and the error says how to turn it on:

```text
cache is not enabled, but the application uses it. Turn it on in config.yaml:

  stack:
    cache: memory

Drivers in profile "plain": memory, redis
```

## What the SDK does with them

At start-up, after reading the configuration, the SDK:

1. Combines the profile's defaults with the `stack:` block. An unknown kind or driver name stops the start, and the
   message lists the names that would work.
2. Logs one line with every component that will run.
3. Starts the components. A component that needs another starts after it; the rest start at the same time.
4. Checks each one: a missing bucket or an unreachable broker stops the start with the address named.
5. Adds each component to `/healthz/ready`, so readiness fails while, say, Redis is unreachable, and recovers with it.
6. Calls `Wire` with the components ready.
7. At shutdown, closes them in reverse order of starting, within the one shutdown time limit.

To see the stack without starting anything:

```bash
go run github.com/datakaveri/dx-common-go/cmd/dx stack      # from the service's root
```

`dx stack` runs the service's main package (`./cmd/server`, or `.`) with `DX_BOOT_MODE=config-check`, which you can
also set yourself, as a deployment check does:

```bash
DX_BOOT_MODE=config-check go run .
```

```text
profile plain — plain JSON API on PostgreSQL
KIND       DRIVER                                CHOSEN BY  START WAVE  ALSO AVAILABLE
database   postgres (PostgreSQL)                 profile    1
cache      redis (Redis)                         config     1           memory
events     rabbitmq (RabbitMQ)                   config     1           memory
storage    minio (MinIO)                         config     1           memory, s3 (opt-in)
search     elasticsearch (Elasticsearch)         config     1           memory
identity   off                                                          keycloak, oidc
api        plain (plain JSON, RFC 9457 errors)   profile    1           envelope
logging    slog (built in)
telemetry  OpenTelemetry (built in)
```

It also checks every enabled component's settings block and reports what is missing.

## The built-in profiles

| | `plain` | `dx` |
|---|---|---|
| For | Any JSON API | Services of the DX platform |
| On by default | database (postgres), api (plain) | database (postgres), identity (dx), api (dx) |
| A service with no database | writes `database: off` under `stack:` | writes `database: off` under `stack:` |
| Responses | The result itself; errors as RFC 9457 problem details | The DX envelope and `urn:dx` errors, unchanged |
| Login (`identity`) | `oidc` or `keycloak`: tokens from any OpenID Connect provider | `dx`: DX gateway headers, workload identity, Keycloak tokens |

Both offer the same infrastructure drivers. Those marked *opt-in* are linked only into a service that adds them
(see [Opt-in drivers](#opt-in-drivers)):

| Kind | Drivers | Settings block |
|---|---|---|
| database | `postgres` | `postgres:` (`dsn`, pool sizes) |
| cache | `memory`; `redis` *opt-in* | `redis:` (`addr`, `password`, `db`, …) |
| events | `memory`; `rabbitmq` *opt-in* | `rabbitmq:` (`url` required, `exchange` defaults to the service name, …) |
| storage | `memory`; `minio`, `s3` *opt-in* | `minio:` or `s3:` (`endpoint`, `region`, `access_key_id`, `secret_access_key`, `bucket` required, `use_ssl`, `force_path_style`) |
| search | `memory`; `elasticsearch` *opt-in* | `elasticsearch:` (`addresses`, `username`, `password`, `api_key`, `index_prefix` defaults to the service name) |
| identity | `oidc`, `keycloak` (plain); `dx` (dx) | `oidc:` or `keycloak:` (`jwks_url`, `issuer`, `audience`); `auth:` for `dx` |
| api | `plain`, `envelope` (plain); `dx` (dx) | `api:`, see [Response styles](response-styles.md) |

The `memory` drivers keep everything inside the process. They suit tests and demos, not production: nothing is
shared between copies of the service, and nothing survives a restart.

### Opt-in drivers

The Redis, S3, Elasticsearch and RabbitMQ client libraries live in separate nested Go modules
([ADR-0007](decisions/0007-nested-driver-modules.md)) so a plain PostgreSQL service never downloads or links them. A
service imports only the driver modules it needs and passes their drivers to `With` in `main`:

| Driver | Nested module and value | Dependencies kept out of core |
|---|---|---|
| `redis` | `drivers/redis`: `redis.Redis` | `go-redis/v9`, `redisotel` (~5 MB) |
| `minio`, `s3` | `drivers/s3`: `s3.MinIO`, `s3.S3` | AWS SDK v2 (~10 MB) |
| `elasticsearch` | `drivers/elastic`: `elastic.Elasticsearch` | `go-elasticsearch/v8` (~17 MB) |
| `rabbitmq` | `drivers/amqp`: `amqp.RabbitMQ` | `amqp091-go` |

```go
Profile: profile.DX().With(s3driver.MinIO, s3driver.S3), // MinIO locally, S3 in the cloud: config.yaml picks
```

Once a driver is added, switching to it or away from it is a change to `config.yaml` again. The profiles still
know the opt-in drivers by name: `dx stack` lists them as `redis (opt-in)`, and a configuration that turns one on
without adding it stops the start-up with what to do:

```text
orders: stack: stack.search: "elasticsearch" is a search driver this service does not link in; import
"github.com/datakaveri/dx-common-go/drivers/elastic" and add it to the profile in main, for example
profile.DX().With(elastic.Elasticsearch)
```

PostgreSQL, the `memory` drivers, the login checks and the response styles live in the core module and are always
available.

## Your own profile

Services that differ only in which components they use share one profile: each one's `stack:` block says what it
runs. A profile of your own is for different conventions: another way to check who is calling, another response
format, another set of drivers to choose from.

A profile is a value. Start from a built-in one and change what differs:

```go
// Orders is our organisation's profile: plain JSON in our envelope,
// Keycloak login, MinIO storage.
func Orders() stack.Profile {
	return profile.Plain().Named("orders").
		Describe("our order services").
		Enable(stack.API, "envelope").
		Enable(stack.Identity, "keycloak").
		With(s3driver.MinIO). // opt-in: add it before turning it on
		Enable(stack.Storage, "minio")
}
```

| Method | Does |
|---|---|
| `Named`, `Describe` | Give the profile its name and its one-line description. |
| `With(drivers…)` | Offer more drivers (a new product, a new kind, or an [opt-in driver](#opt-in-drivers)). |
| `Suggest(kind, driver, how)` | Name a driver the profile does not link, and how to add it: `dx stack` lists it as opt-in, and a configuration that asks for it is told `how`. |
| `Enable(kind, driver)` | Turn a kind on by default, with that driver. |
| `Optional(kind)` | Let the application start without it. |
| `Disable(kind)` | Turn a kind off by default. |

The configuration file can still change any of these defaults.

### Real example: external platform profile (`p3dx`)

An external platform outside DX never needs to add its conventions to `dx-common-go`. In Phase 7, `p3dx_gov_layer`
defined its own `p3dx` profile inside its own repository (`internal/p3dxprofile`) by composing `profile.Plain()` with
only the single opt-in driver module it uses (`drivers/amqp`) and the `envelope` response style:

```go
package p3dxprofile

import (
	"github.com/datakaveri/dx-common-go/drivers/amqp"
	"github.com/datakaveri/dx-common-go/platform/profile"
	"github.com/datakaveri/dx-common-go/platform/stack"
)

func Profile() stack.Profile {
	return profile.Plain().Named("p3dx").
		Describe("P3DX governance services (PostgreSQL, RabbitMQ, envelope)").
		With(amqp.RabbitMQ).
		Enable(stack.Database, "postgres").
		Enable(stack.Events, "rabbitmq").Optional(stack.Events).
		Enable(stack.API, "envelope")
}

// DefaultAPIConfig configures the envelope style to emit P3DX's exact JSON shape:
// {"status":"SUCCESS", ...} and {"status":"FAILED","error":"<CODE>","message":"<detail>"}.
func DefaultAPIConfig() map[string]any {
	return map[string]any{
		"api.success.fields": map[string]any{"status": "SUCCESS"},
		"api.error.fields":   map[string]any{"status": "FAILED"},
		"api.error.code":     "error",
		"api.error.message":  "message",
	}
}
```

Key takeaways from that pattern:

- **Zero unused heavy drivers:** `p3dx_gov_layer`'s `go.mod` requires only core `dx-common-go` and `drivers/amqp`
  (no AWS, Elasticsearch, Redis, Gin, Zap, or Testcontainers).
- **Optional dependencies stay non-fatal:** `Optional(stack.Events)` lets RabbitMQ reconnect in the background if the
  broker is temporarily down, and the service's config loader defaults `stack.events` to `off` when `RMQ_URL` is
  unset.
- **Custom identity still fits cleanly:** `identity` stays off by default (while `keycloak` and `oidc` remain
  available in `config.yaml`) so P3DX's multi-realm JSON Web Key Set (JWKS) and proof-of-possession verifier works
  without requiring a single-realm `KEYCLOAK_JWKS_URL` at boot.

## Your own driver

A driver is data plus one function that opens it:

```go
var Memcached = stack.Driver{
	Kind:    stack.Cache,
	Name:    "memcached",
	Summary: "Memcached",
	Config:  func() any { return new(memcachedConfig) }, // settings block "memcached:"
	Open: func(ctx context.Context, env *stack.Env) (*stack.Unit, error) {
		var cfg memcachedConfig
		if err := env.Config(&cfg); err != nil {
			return nil, err
		}
		c, err := newMemcachedCache(cfg)
		if err != nil {
			return nil, err
		}
		return &stack.Unit{
			Value: cache.Cache(c), // what app.Cache() returns
			Check: c.Ping,         // readiness
			Close: c.Close,        // shutdown
		}, nil
	},
}
```

Offer it with `profile.Plain().With(Memcached)`, then choose it in config with `cache: memcached`. A settings struct
with a `Validate() error` method is checked at start-up and by `config-check`. A driver that needs another
component lists its kind in `Needs` and reads it with `env.Use(kind)`; it then starts after that component.

A new kind works the same way: `stack.Kind("ledger")` with its own drivers, read in `Wire` with
`bootstrap.Use[Ledger](app, "ledger")`.

## Existing services

A service that sets no `Profile` runs exactly as before: `bootstrap.Deps` still opens its database, cache and
broker. A service that sets a profile and also `Deps.Postgres` is refused at start-up, so the database is never
opened twice.
