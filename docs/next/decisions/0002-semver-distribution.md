---
title: "ADR-0002: Semver releases"
description: dx-common-go is released as semver tags with a changelog; local replace stays a development convenience.
---

# ADR-0002: Semver releases

:::caution[Next-gen SDK: in development on `dev-next`]
This page describes dx-common-go's `dev-next` branch, not `dev`. Services on `dev` still use the APIs in the rest of
this site. See [Next-gen SDK](../index.md) for what `dev-next` is and how to build against it.
:::

**Status:** accepted for `dev-next`, 2026-12-09; takes effect on `dev` when `dev-next` is promoted. **Supersedes (on promotion):** the "replace-only, weak compatibility" distribution stance in
cdpg-claude's PLATFORM-ARCHITECTURE §0.

## Context

Every DX service required `github.com/datakaveri/dx-common-go v0.1.0`, a version that was never tagged, and resolved
it with `replace github.com/datakaveri/dx-common-go => ../dx-common-go`. The only tags were `v2.4.RC1` and
`v2.4.RC2`, which are not valid Go module versions. That worked inside one workspace, where every service builds
against the same checkout and `fleet-check.sh` shows the blast radius of a change before it merges. It does not work
for anyone outside it: p3dx, another team, or a CI job building one service in isolation has nothing to pin.

## Decision

1. **Releases are semver tags** (`vMAJOR.MINOR.PATCH`), starting at **v0.3.0**, tagged on `dev` when `dev-next` is promoted. Until then `dev-next` is pinned by commit.
2. **Every release has a `CHANGELOG.md` entry** (Keep a Changelog format) saying what was added, changed, deprecated
   and removed, and what a service must do.
3. **Before v1.0.0**, a minor release may change the public API, and says so in its changelog. **From v1.0.0**, a
   breaking change needs a new major version.
4. **`apidiff` runs in CI** (roadmap Phase 2) and reports every public API change, so a breaking change cannot be
   released by accident.
5. **Local development is unchanged.** Inside the DX workspace, services may keep the `replace` directive or use
   `go.work`; `fleet-check.sh` remains the pre-merge gate. A service's `require` line should name a real tag.

## Consequences

- p3dx and other consumers pin a version and upgrade deliberately.
- The changelog becomes the upgrade guide; this site's [release notes](../../release-notes.md) link to it once
  `dev-next` is promoted.
- Deprecation needs a release to land in before removal, which is the clock [principle 6](../principles.md)
  asks for.
