---
title: Next-gen SDK (dev-next)
description: What the dev-next line of dx-common-go is, how it relates to dev, and how to build against it.
---

# Next-gen SDK (`dev-next`)

dx-common-go is becoming the one SDK for DX Go services and for other Go platforms: one way to do each thing, with the
libraries underneath (zap, chi, pgx, …) hidden so they can change without touching a service. That work changes APIs
other teams use every day, so it does **not** go to `dev` yet. It lives on its own long-running branch, **`dev-next`**,
in dx-common-go and in each service that adopts it.

It is meant for two kinds of developer: DX service teams, who get the Data Exchange conventions by choosing the DX
profile, and anyone building a production Go API on Postgres, who gets a plain profile with no DX-specific behaviour.
See [Who it is for](principles.md#who-it-is-for).

Everything else on this site describes `dev`. The pages in this section describe `dev-next`.

## How the branches relate

~~~mermaid
%%{init: {'gitGraph': {'mainBranchName': 'dev'}}}%%
gitGraph
  commit id: "dev"
  branch dev-next
  checkout dev-next
  branch feat/slog-logging
  commit id: "slog"
  checkout dev-next
  merge feat/slog-logging
  checkout dev
  commit id: "team feature"
  checkout dev-next
  merge dev id: "sync dev"
  branch feat/next-thing
  commit id: "phase 2"
  checkout dev-next
  merge feat/next-thing
  checkout dev
  merge dev-next id: "promotion"
~~~

| | `dev` | `dev-next` |
|---|---|---|
| Who builds on it | every team | the SDK programme |
| Feature branches start from | `dev` | `dev-next` |
| Pull requests target | `dev` | `dev-next` |
| Flow between them | — | `dev` is merged **into** `dev-next` regularly; never the reverse until promotion |

Rules for the `dev-next` line:

1. **It never falls behind.** `dev` is merged into `dev-next` regularly. New code that arrives that way is brought up
   to the `dev-next` rules in the same change (for example, new zap logging in a service is moved to slog).
2. **`dev` services keep building against it.** dx-common-go's `dev-next` keeps a bridge for every API it deprecates, so
   every service on `dev` still builds and passes its tests against it. That is checked before each sync is merged.
3. **Promotion is one reviewed pull request** per repository, `dev-next` → `dev`, when the fleet is ready. Then v0.3.0
   is tagged ([ADR-0002](decisions/0002-semver-distribution.md)) and this section moves into the main docs.

## Where it exists today

| Repository | `dev-next` contains |
|---|---|
| dx-common-go | Phase 1: `log/slog` logging ([Logging](logging.md)). Phase 2: the [enforcement kit](enforcement-kit.md). Phase 3: the sealed [public API](public-api.md), [the stack](stack.md) with profiles, [response styles](response-styles.md), object storage and search, and the [quick start](quickstart.md). Phase 4: a [platform home](platform-homes.md) for every job that needed a legacy package. Phase 5 (started): [aliases and allowed names](list-endpoints.md) for list endpoints, [OpenAPI documents and request checks](openapi.md) |
| dx-user-go | migrated to slog, no zap import, on the enforcement kit, built against the sealed API; every list endpoint on `platform/filter` with its existing contract ([ADR-0006](decisions/0006-existing-list-contracts.md)); OpenAPI through `platform/http/openapi` |
| other services | none yet: each gets a `dev-next` when its migration starts ([Roadmap](roadmap.md)) |

## Building a service against `dev-next`

Services resolve dx-common-go through the committed `replace … => ../dx-common-go`, so the sibling folder decides
which SDK a service builds against:

~~~bash
cd cdpg-claude/dx-common-go && git switch dev-next
cd ../dx-user-go            && git switch dev-next
go build ./... && go test ./...
~~~

To keep your usual folders on `dev`, use separate worktrees instead (a worktree is a second working folder of the
same repository):

~~~bash
git -C cdpg-claude/dx-common-go worktree add ../../worktrees/dx-common-go-next dev-next
git -C cdpg-claude/dx-user-go   worktree add ../../worktrees/dx-user-go-next   dev-next
ln -sfn dx-common-go-next worktrees/dx-common-go   # so ../dx-common-go resolves from the dx-user-go worktree
~~~

## In this section

- [Principles](principles.md): the nine rules the SDK is built by.
- [Roadmap](roadmap.md): phases 0–7 to v1.0.0.
- [Logging](logging.md): `log/slog` and the pipeline behind it.
- [Enforcement kit](enforcement-kit.md): the lint configuration and analyzers every service runs.
- [Migrating from zap to slog](migrate-zap-to-slog.md): the recipe for a service.
- [Quick start](quickstart.md): a JSON API on PostgreSQL in about 90 lines.
- [The stack](stack.md): profiles, components, and how `config.yaml` decides what runs.
- [Response styles](response-styles.md): `dx`, `plain`, or your own envelope.
- [Where the legacy packages went](platform-homes.md): each old import and its platform home.
- [Moving a list endpoint without breaking its clients](list-endpoints.md): aliases, allowed names, parity tests.
- [OpenAPI documents and request checks](openapi.md): the router serves the document and refuses requests that do
  not match it.
- Decisions: [ADR-0001 slog](decisions/0001-slog-logging-api.md) · [ADR-0002 semver](decisions/0002-semver-distribution.md) · [ADR-0003 enforcement kit](decisions/0003-enforcement-kit.md) · [ADR-0004 the stack](decisions/0004-stack.md) · [ADR-0005 existing message contracts](decisions/0005-existing-message-contracts.md) · [ADR-0006 existing list contracts](decisions/0006-existing-list-contracts.md)
