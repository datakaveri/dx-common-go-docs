---
title: "ADR-0003: The enforcement kit ships with the SDK"
description: Services get the lint configuration from the SDK they build against; dxvet lives in its own module and runs through dx vet, not a tool directive.
---

# ADR-0003: The enforcement kit ships with the SDK

:::caution[Next-gen SDK: in development on `dev-next`]
This page describes dx-common-go's `dev-next` branch, not `dev`. Services on `dev` still use the APIs in the rest of
this site. See [Next-gen SDK](../index.md) for what `dev-next` is and how to build against it.
:::

**Status:** accepted for `dev-next`, 2026-12-10. Roadmap Phase 2. Details: [Enforcement kit](../enforcement-kit.md).

## Context

Every service had a copy of the same `.golangci.yml`, differing only in its name, and none of the "one way" rules:
any service could import pgx, gin, go-redis or viper directly, read the environment, or start its own server. A rule
that lives only in a document is not followed. The rules have to run in each service's CI, they have to change when
the SDK changes, and a service that is not migrated yet must still be able to adopt them.

Three constraints shaped the answer:

- golangci-lint cannot extend a shared configuration file. Each service needs the whole file.
- Some rules are not import bans: hand-written SQL paging and a service starting its own server need the code's
  types and shape. They need Go analyzers.
- Go tools registered in a service's `go.mod` (`tool` directive) share the service's dependency graph. Adding the
  analysis toolchain (`golang.org/x/tools`) that way raised dx-user-go's production `x/crypto`, `x/net` and `x/sys`
  versions. Putting the analyzers in the SDK module would have done the same to every service.

## Decision

1. **The lint configuration is embedded in the SDK** (`internal/lintkit/golangci.yml`) and written into a service by
   `dx lint config`. `go run` resolves `cmd/dx` through the service's own dependency on the SDK, so a service gets the
   rules of the version it builds against. `dx lint config -check` in CI fails on drift.
2. **A service edits only its ratchet block**: the files that still break a rule, one per entry, each with its
   reason. The block only shrinks.
3. **The analyzers live in a separate module, `vet/`** (`github.com/datakaveri/dx-common-go/vet`), and run through
   `dx vet`, which builds `dxvet` from the SDK checkout the service resolves. Neither the SDK nor any service
   depends on the analysis toolchain.
4. **Analyzer exceptions are `//dxvet:allow <analyzer> <reason>` lines**. A directive without a reason, or one that
   no longer suppresses anything, is itself a finding.
5. **The SDK lists every public API change on every pull request** (`apidiff`); incompatible changes need a
   `CHANGELOG.md` change ([ADR-0002](0002-semver-distribution.md)).
6. **The rest of the fleet is measured, not gated**, in Phase 2: `fleet-check.sh --lint` reports each service's
   distance to the kit. A service adopts the kit when it migrates (Phase 5). dx-user-go adopts it now.

## Consequences

- One rule set across the fleet, changed in one place, and upgraded with the SDK.
- A new rule reaches a service only when it upgrades the SDK and re-runs `dx lint config`; until then its CI keeps
  the rules it had.
- `dx vet` needs a checkout of the SDK (the `replace` or `go.work` the workspace already uses). From the module cache
  it cannot find `vet/`, because nested modules are not part of a module download; once the SDK is tagged, `vet/`
  gets its own tags and `go run …/vet/cmd/dxvet@version` works without a checkout.
- The ratchet does not detect an entry whose file was already fixed; review and `fleet-check --lint` (which lints
  with the bare kit) cover that. `//dxvet:allow` lines do detect it.
