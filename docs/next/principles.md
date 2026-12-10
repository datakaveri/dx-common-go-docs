---
title: Principles
description: Who dx-common-go is for, and the nine rules it is built by.
---

# Principles

:::caution[Next-gen SDK: in development on `dev-next`]
This page describes dx-common-go's `dev-next` branch, not `dev`. Services on `dev` still use the APIs in the rest of
this site. See [Next-gen SDK](index.md) for what `dev-next` is and how to build against it.
:::

dx-common-go is the one SDK for DX Go services and for other Go platforms built on the same stack. The nine rules
below decide what goes into it, what shape it takes, and when something leaves. A design that breaks one of them needs
an [ADR](decisions/0001-slog-logging-api.md) that says why.

## Who it is for

Two kinds of developer use the same SDK:

- **A DX service team.** They want the Data Exchange conventions without thinking about them: the DX response format
  and error codes, Keycloak and gateway login, the DX gRPC contracts, and the shared infrastructure (RabbitMQ, Redis,
  object storage, search).
- **Anyone building a production Go API**, who may know nothing about Data Exchange. They want an HTTP API on
  Postgres with proper logging, health checks, metrics, graceful shutdown and configuration, and nothing else: no
  URNs, no Keycloak, no message broker, and none of those libraries in their `go.mod`.

Both are served by splitting the SDK into three parts:

~~~mermaid
flowchart TB
  S["service code"]
  subgraph P["profiles: conventions, chosen with one option"]
    DX["DX profile<br/>DX response format · urn:dx error codes<br/>Keycloak + gateway login · DX gRPC contracts"]
    PL["plain profile<br/>plain JSON · RFC 9457 errors<br/>any OIDC provider"]
  end
  C["core: mechanisms<br/>bootstrap · config · http · errors · log · sql · health"]
  subgraph D["drivers: one Go module each, imported only when used"]
    PG["postgres"]
    RD["redis"]
    MQ["rabbitmq"]
    OS["object storage"]
    SE["search"]
  end
  S --> P
  S --> C
  P --> C
  C -. ports .-> D
~~~

The **core** holds mechanisms only. **Profiles** hold conventions. **Drivers** hold the libraries that talk to
infrastructure, each in its own module, so a service pulls in only the ones it uses. Today the DX conventions are
built into the core and every driver ships in one module; [principle 9](#9-mechanism-in-the-core-conventions-in-profiles)
and the [roadmap](roadmap.md) (phases 3 and 6) change that.

## 1. One way

Each concern has exactly one package. A second way of doing the same thing is a defect to remove, not an option to
document. Today that rule is mid-flight: the legacy tree (`auth`, `database/postgres`, `messaging`, `middleware`,
`logging`, …) still exists beside `platform/`. It is marked deprecated, and the [roadmap](roadmap.md) deletes it.

## 2. A stable API, private internals

The public API uses **only standard-library types and dx types**. Third-party libraries live in unexported code or
under `internal/`, where the Go toolchain refuses imports from other modules. Where a driver must be reachable, it is
through one named, greppable escape hatch (`platform/database/sql/pgx`), never through a method on a general type.

The split is what makes change cheap. The public API changes only through a versioned release
([principle 7](#7-semver-for-consumers)); everything behind it can be replaced inside the SDK, and no service has to
change.

## 3. Ports and drivers

Each capability is a small interface (the port), and the SDK supplies the implementation (the driver). Services
depend on the port and cannot tell which driver is behind it, so the driver can change in one place.

| Port | Driver today | Same pattern elsewhere |
|---|---|---|
| `slog.Handler` behind `*slog.Logger` | the platform pipeline over `slog.JSONHandler` | `log/slog` itself: `Logger` in front, `Handler` behind |
| `dxsql.DB`, `dxsql.Manager` | pgx | `database/sql` in front, `database/sql/driver` behind |
| `events.Bus` | RabbitMQ (amqp091) | OpenTelemetry: instrument against the API, never the SDK |
| `cache.Store` | Redis, in-memory | |
| `http.Handler` from `httpx.NewRouter` | chi | |

OpenTelemetry states the rule plainly: "Instrumentation authors MUST NOT directly reference any SDK package of any
kind, only the API" ([specification overview](https://opentelemetry.io/docs/specs/otel/overview/)). Replace
"instrumentation authors" with "services" and "SDK" with "driver" and it is this rule.

## 4. One composition root

`platform/bootstrap` builds every driver from configuration, in a fixed order (config, logger, telemetry, migrations,
stores, `Wire`, serve), and shuts them down in reverse. Services receive ready interfaces; they never construct a
driver. Because bootstrap owns the order, and not each service, nothing can be used before the thing it depends on is
ready, and shutdown always releases things in the reverse order.

## 5. Layering is enforced, not documented

~~~mermaid
flowchart TB
  S["service code: domain + handlers<br/>stdlib + dx-common-go platform/ only"]
  subgraph SDK["dx-common-go"]
    L3["L3 root · bootstrap"]
    L2["L2 edges · http · grpc · event consumers"]
    L1["L1 capabilities · database/sql · cache · events · authz · security · health"]
    L0["L0 kernel · errors · paging · filter · config · identity · observability/log"]
    D["drivers (private) · slog handlers · chi · pgx · amqp091 · go-redis · OTel SDK"]
  end
  S --> L3 & L2 & L1 & L0
  L3 --> L2 --> L1 --> L0
  L1 -. implemented by .-> D
~~~

A package may import its own layer and the layers below, never above. Nothing imports `bootstrap`. L0 packages import
nothing else from `platform/`. Drivers are imported only by the package that adapts them. `depguard` rules in the
SDK's `.golangci.yml` fail the build when any of this is broken; the same kit ships to services.

## 6. Deprecate, then delete, on a clock

A replaced API is marked `// Deprecated:` with what to use instead. A bridge keeps old callers compiling. A lint
ratchet stops new callers: the list of files allowed to use the old API only shrinks. Removal happens at a stated
roadmap phase, never by surprise: an API is marked, its users are moved, and only then is it removed.

## 7. Semver for consumers

Releases are real semver tags with a `CHANGELOG.md`, and `apidiff` in CI reports every change to the public API.
Until v1.0.0 a minor release may change the API, and its changelog entry says what a service must do. Inside the
DX workspace, services may still build against a local checkout with `go.work`; a release tag is what everyone else
pins. See [ADR-0002](decisions/0002-semver-distribution.md).

## 8. Docs are part of the change

A change is not finished until it has godoc on every exported symbol, a runnable `Example` where the usage is not
obvious, a page on this site with a diagram where the structure is not obvious, and a go-learning lesson for a new
pattern. Documentation that disagrees with the code is a defect, like a failing test.

## 9. Mechanism in the core, conventions in profiles

The core provides **mechanisms**: routing, request binding, error mapping, an authentication hook, logging, SQL
access, health and lifecycle. It does not decide **conventions**: what a response body looks like, how errors are
named, which identity provider issues tokens, which contracts a service speaks. Those live in a **profile**, chosen
with one option:

| | DX profile | plain profile |
|---|---|---|
| Success body | the DX format (`type`, `title`, `result`, `paginationInfo`), byte for byte as today | plain JSON |
| Errors | `urn:dx:…` error codes | RFC 9457 problem details (`application/problem+json`) |
| Login | Keycloak tokens, gateway subject headers, service-to-service identity | any OpenID Connect provider (issuer + JWKS) |
| Extras | DX gRPC contracts, URN namespaces | none |

Heavy drivers live in their own Go modules, so choosing what to use also decides what a service downloads, scans and
links. A service that uses only Postgres never has an object-storage or search client in its `go.mod`.

Existing DX services keep today's behaviour exactly; the bridge rule ([principle 6](#6-deprecate-then-delete-on-a-clock))
applies to conventions as it does to APIs. Planned for [Phase 3](roadmap.md) (profiles) and Phase 6 (driver modules).
