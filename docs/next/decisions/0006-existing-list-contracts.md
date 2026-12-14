---
title: "ADR-0006: Existing list contracts keep working"
description: List endpoints move off the legacy list parser without turning any request that works today into an error; the platform filter contract gains aliases and allowed names for that.
---

# ADR-0006: Existing list contracts keep working

:::caution[Next-gen SDK: in development on `dev-next`]
This page describes dx-common-go's `dev-next` branch, not `dev`. Services on `dev` still use the APIs in the rest of
this site. See [Next-gen SDK](../index.md) for what `dev-next` is and how to build against it.
:::

**Status:** accepted for `dev-next`, 2026-12-14. Roadmap Phase 5. Details: [Moving a list endpoint without breaking
its clients](../list-endpoints.md).

## Context

List endpoints read filters, time ranges, sort and paging from the query string. Older endpoints use the legacy list
parser (`request.From`); newer ones use `platform/filter`, `platform/paging` and `dxsql.ListSchema`. The legacy tree
is deleted in Phase 6, so every endpoint has to move.

The two parsers accept different query strings. The legacy one names the end of a time range `endtime` (the Java
convention, which the web UI sends); the platform one names it `endTime`. The legacy one also accepts `search_term`,
`cursor`, `time`, `endtime` and `timerel` on every endpoint, used or not. Moving an endpoint as it was would make
those requests fail. In dx-user-go this had already happened: endpoints moved earlier answered 400 to `endtime`.

## Decision

Option B of the three put to the owner (2026-12-14):

1. **Both names are accepted.** `filter.Spec.Alias(old, canonical)` reads an older name as the documented one.
   `endTime` stays the documented name; `endtime` is accepted for existing clients. A request with both is a 400.
2. **Names the legacy parser always accepted stay accepted** on the endpoints that move, through `Spec.Allow`, and
   are ignored where the endpoint does not use them.
3. **Requests that were already wrong may become a 400:** a non-integer page or size, the same sort field twice, a
   malformed time, an unknown `timerel`. Error wording may change.
4. **Each move is proven** by a parity test against the legacy code on a real database.

Two more additions came out of the moves: `filter.Request.Without` (a service decides a filter itself, such as
pinning a listing to the caller) and `dxsql.OrderBy` (the sort order for a hand-written statement).

## Consequences

- No client has to change. Requests that worked before return the same rows in the same order.
- Where a legacy listing had no tie-break, tied rows now come back in a fixed order instead of the database's.
- A request that names both `endtime` and `endTime` is refused; no known client sends both.
- The alias is part of the endpoint's contract, so removing it later is a breaking change, to be announced like one.

## Alternatives considered

- **A: accept the differences.** Simpler, but every client sending `endtime` breaks, including the web UI.
- **C: keep the legacy parser** for the endpoints that use it. Blocks deleting the legacy tree in Phase 6.
