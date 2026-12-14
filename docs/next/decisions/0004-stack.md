---
title: "ADR-0004: The stack — profiles, components and the stack: block"
description: An application names a profile and the kinds of infrastructure it uses; config.yaml decides which drivers run; bootstrap starts, checks and stops them.
---

# ADR-0004: The stack — profiles, components and the `stack:` block

:::caution[Next-gen SDK: in development on `dev-next`]
This page describes dx-common-go's `dev-next` branch, not `dev`. Services on `dev` still use the APIs in the rest of
this site. See [Next-gen SDK](../index.md) for what `dev-next` is and how to build against it.
:::

**Status:** accepted for `dev-next`, 2026-12-11. Roadmap Phase 3. Details: [The stack](../stack.md),
[Response styles](../response-styles.md), [Quick start](../quickstart.md).

## Context

Every service's `main` opened its own database pool, cache client, broker connection and storage client, added its
own health checks and closed them in its own order. A developer outside DX met DX conventions (the response
envelope, `urn:dx` errors, the gateway's login headers) with no way to opt out. [Principle 9](../principles.md)
asks for mechanism in the SDK and conventions in profiles; a first design made a profile an interface that writes
responses, and it was judged too complicated for what it did. A profile has to describe the whole set of
infrastructure an application runs on, and the person who deploys it has to be able to change that set.

## Decision

1. Infrastructure is a set of **components**, one per **kind**: `database`, `cache`, `events`, `storage`, `search`,
   `identity`, `api`. Logging and telemetry are always on.
2. A **driver** provides a kind (`redis` or `memory` for the cache …). It is data plus one `Open` function returning
   the value, its readiness check and its closer.
3. A **profile** is a named set of drivers with the ones on by default. It is a value: an organisation builds its own
   from a built-in one with `Named`, `With`, `Enable`, `Disable`, `Optional`. Built in: `plain` and `dx`.
4. **The configuration file decides what runs.** The `stack:` block turns a kind on, off, to another driver, or
   optional; `STACK_<KIND>` overrides it. Each driver reads its own settings block. Code names a profile and asks
   for kinds, never for a driver.
5. **Bootstrap runs the stack:** combines profile and config, starts components in dependency order (parallel where
   nothing depends on another), adds each to readiness, hands them to `Wire`, and closes them in reverse within one
   shutdown time limit. Every mistake stops the start with the fix spelled out.
6. The response format is the `api` component: `dx` (unchanged, and the default for a router with no style), `plain`
   (RFC 9457 errors) or `envelope` (configured fields and key names).
7. Object storage (`platform/storage`) and search (`platform/search`) get their SDK interfaces in this phase, so
   the stack can offer them.
8. **There is no default profile** (decided 2026-12-14). A service that uses the stack names its profile in code; a
   service that names none runs exactly as before.
9. **The SDK ships two profiles, `plain` and `dx`.** A project with conventions of its own defines its profile in
   its own code, starting from `plain`. p3dx will do this when it adopts the SDK: PostgreSQL, RabbitMQ, Keycloak
   login and its `{status, error, message}` envelope.

## Consequences

- The same binary runs on real infrastructure or entirely in memory, by configuration alone.
- A deployment can switch a component off, change its product, or make it optional without a rebuild.
- Every existing service builds and runs unchanged; the public API only grows.
- Importing the built-in profiles links every built-in driver into the binary. Splitting heavy drivers into their own
  modules is Phase 6.
