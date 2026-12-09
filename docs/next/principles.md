---
title: Principles
description: The eight rules dx-common-go is built by, and the engineering they borrow from.
---

# Principles

:::caution[Next-gen SDK: in development on `dev-next`]
This page describes dx-common-go's `dev-next` branch, not `dev`. Services on `dev` still use the APIs in the rest of
this site. See [Next-gen SDK](index.md) for what `dev-next` is and how to build against it.
:::

dx-common-go is the one SDK for DX Go services and for other Go platforms built on the same stack. These eight rules
decide what goes into it, what shape it takes, and when something leaves. A design that breaks one of them needs an
[ADR](decisions/0001-slog-logging-api.md) that says why.

## 1. One way

Each concern has exactly one package. A second way of doing the same thing is a defect to remove, not an option to
document. Today that rule is mid-flight: the legacy tree (`auth`, `database/postgres`, `messaging`, `middleware`,
`logging`, …) still exists beside `platform/`. It is marked deprecated, and the [roadmap](roadmap.md) deletes it.

## 2. A stable API, private internals

The public API uses **only standard-library types and dx types**. Third-party libraries live in unexported code or
under `internal/`, where the Go toolchain refuses imports from other modules. Where a driver must be reachable, it is
through one named, greppable escape hatch (`platform/database/sql/pgx`), never through a method on a general type.

The Linux kernel keeps the same split. Its system-call interface "is very stable over time, and will not break", while
interfaces inside the kernel change freely, so that the kernel can improve without breaking programs
([stable-api-nonsense](https://www.kernel.org/doc/html/latest/process/stable-api-nonsense.html)).

## 3. Ports and drivers

Each capability is a small interface (the port), and the SDK supplies the implementation (the driver). Services
depend on the port and cannot tell which driver is behind it, so the driver can change in one place.

| Port | Driver today | Same pattern elsewhere |
|---|---|---|
| `slog.Handler` behind `*slog.Logger` | the platform pipeline over `slog.JSONHandler` | kernel VFS: `read()` in front, `struct file_operations` behind |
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
driver. The kernel's initcall levels play the same role: a subsystem cannot run before the one it depends on, because
the ordering is owned by the core and not by each subsystem.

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
roadmap phase, never by surprise. The kernel's deprecation practice is the model: a feature is marked, its users are
moved, then it goes.

## 7. Semver for consumers

Releases are real semver tags with a `CHANGELOG.md`, and `apidiff` in CI reports every change to the public API.
Until v1.0.0 a minor release may change the API, and its changelog entry says what a service must do. Inside the
DX workspace, services may still build against a local checkout with `go.work`; a release tag is what everyone else
pins. See [ADR-0002](decisions/0002-semver-distribution.md).

## 8. Docs are part of the change

A change is not finished until it has godoc on every exported symbol, a runnable `Example` where the usage is not
obvious, a page on this site with a diagram where the structure is not obvious, and a go-learning lesson for a new
pattern. Documentation that disagrees with the code is a defect, like a failing test.
