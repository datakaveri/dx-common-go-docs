---
title: Moving a list endpoint without breaking its clients
description: How a list endpoint moves from the legacy list parser to platform/filter, paging and dxsql while every request that works today keeps working.
---

# Moving a list endpoint without breaking its clients

:::caution[Next-gen SDK: in development on `dev-next`]
This page describes dx-common-go's `dev-next` branch, not `dev`. Services on `dev` still use the APIs in the rest of
this site. See [Next-gen SDK](index.md) for what `dev-next` is and how to build against it.
:::

A **list endpoint** returns one page of rows, filtered and sorted by query parameters such as
`?status=pending&sort=createdAt:desc&page=2&size=10`. dx-common-go has two ways to read those parameters:

- the **legacy list parser**: `request.From(r)…Build()`, with SQL built by `database/postgres/query`;
- the **platform** way: a filter contract (`platform/filter.Spec`), page and sort parameters (`platform/paging`)
  and a list schema that turns them into SQL (`platform/database/sql.ListSchema`, imported as `dxsql`).

The two accept slightly different query strings. Moving an endpoint from the first to the second without care turns
some requests that work today into errors. This page shows how to move one so that existing clients see no
difference, using four additions to the SDK made for that purpose. The decision behind it is
[ADR-0006](decisions/0006-existing-list-contracts.md).

## What the two parsers disagree on

| Request | Legacy parser | Platform parser |
|---|---|---|
| End of a time range | `endtime`, `<field>_endtime` | `endTime`, `<field>_endTime` |
| `search_term`, `cursor`, `time`, `endtime`, `timerel` on an endpoint that does not use them | accepted and ignored | refused: unknown parameter |
| `page=abc` | silently page 1 | 400 |
| The same sort field twice | accepted | 400 |
| A malformed time, or an unknown `timerel` | a database error, or the filter silently dropped | 400 |
| A sort key without a direction (`sort=status`) | 400 | ascending |
| Wording of an unknown-parameter error | `invalid query parameter: x` | `paging: x: unknown query parameter` |

The first two rows matter most: clients send those names today (the web UI sends `time`, `endtime` and `timerel`).
The rest are cases where the platform parser is stricter about requests that were already wrong, and were accepted
as they are.

## The four additions

### Accept an older parameter name: `Spec.Alias`

`Alias(old, canonical)` returns a copy of the spec that reads `old` as if it were `canonical`. The canonical name is
the one to document; the alias is for clients that predate it.

```go
spec := filter.MustNew(
    []filter.Field{filter.StringSet("status", keyStatus)},
    filter.DefaultTime("createdAt", keyCreatedWindow),
).Alias("endtime", "endTime")
```

A request that carries both names is a 400 (`use either endTime or endtime, not both`): the two could disagree, and
picking one silently would hide that. `Alias` panics if `canonical` is not a name the spec parses, or if `old` is
already accepted. Specs are built once at start-up, so a mistake stops the service before it serves anything.

### Accept names the endpoint ignores: `Spec.Allow`

`Allow(names...)` returns a copy that also accepts the given names **without parsing them**. Use it for a name the
handler reads itself (a search term), or for names existing clients send that the endpoint never used:

```go
spec = spec.Allow("search_term")
```

An allowed name is not a filter, so it can never widen or narrow the result. Every other unknown name is still a 400.

### Decide a filter in the service: `filter.Request.Without`

Some listings decide a filter themselves. A user's own delegations, for example, are pinned to the caller, whatever
`delegatorId` the query names. The legacy parser did this by overwriting the client's value; on the platform side,
`Without(keys...)` returns a copy of the parsed request without those filters, and the service adds its own
condition:

```go
filters := query.Filters.Without(keyDelegatorID) // the caller is the delegator
preds, orders, err := listSchema.Compile(filters, query.Page.Sort)
// …
preds = append(preds, dxsql.Eq("delegator_id", callerID))
```

The original request is left unchanged. The same method covers a value the service rewrites: in the delegation
listings, `status=expired` becomes "stored as active, with an expiry date in the past".

### Write the SQL yourself: `dxsql.OrderBy`

`ListSchema.Compile` returns conditions and a sort order. Most endpoints hand both to the query builder. When a
statement has a shape the builder does not produce (for example, rows read as one JSON value each with `to_jsonb`),
`dxsql.Where` renders the conditions and `dxsql.OrderBy` renders the order:

```go
where, args := dxsql.Where(preds, 0)
stmt := "SELECT to_jsonb(t) FROM asset_request t WHERE " + where + dxsql.OrderBy(orders) + " LIMIT $n OFFSET $m"
```

Only column names from the schema reach the SQL text; values are always bound as arguments.

## Rows that tie

Sorting by a column with repeated values (`status`, say) leaves the order of the tied rows to the database, and with
offset paging a row can then appear on two pages and another on none. A **tie-break** is a unique column added at
the end of the sort to fix this.

The legacy parser's `TieBreak("id")` sorts the extra column in the direction of the last sort key.
`ListSchema.TieBreak` has a fixed direction. Where an endpoint had the legacy tie-break, keep its direction (dx-user-go
has a small helper for it); where it had none, add `ListSchema.TieBreak`: the order of tied rows was undefined
before, so any fixed order is an improvement.

## Checking a move: parity tests

A **parity test** runs the old code and the new code on the same input and requires the same output. For a list
endpoint:

1. Copy the legacy parser chain and the legacy SQL into the test file, as they were before the move.
2. Seed a real PostgreSQL database (`dxtest/containers`) with rows that have both distinct and repeated values.
3. For each of 20–30 query strings (filters, each time parameter, each sort key, pages), run both and compare the row
   ids, their order, the total count and the page information.
4. Check that every parameter name the legacy parser accepted is still accepted, and every request it refused is
   still refused.
5. Break the new code on purpose (flip a comparison, drop a condition) and confirm the test fails, then restore it.

Also check that most comparisons select rows: two empty results always match, and prove nothing. The legacy copies
are deleted with the legacy packages in Phase 6.

## Where this is done

On dx-user-go's `dev-next` every list endpoint has moved this way, each with a parity test: user and custom-role
listings, asset requests, delegations and the delegation report, the admin CSV reports and share listings.
