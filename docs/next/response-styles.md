---
title: Response styles
description: How an API's successful responses and errors look on the wire — dx, plain or a configured envelope — chosen in config, with handlers unchanged.
---

# Response styles

:::caution[Next-gen SDK: in development on `dev-next`]
This page describes dx-common-go's `dev-next` branch, not `dev`. Services on `dev` still use the APIs in the rest of
this site. See [Next-gen SDK](index.md) for what `dev-next` is and how to build against it.
:::

A handler returns a value or an error; it never writes JSON itself. The **response style** decides how that value
and that error look on the wire. It is the `api` component of [the stack](stack.md), so it is chosen in
`config.yaml`, and changing it changes no handler.

```yaml
stack:
  api: plain        # or dx, or envelope
```

The router uses the application's style when it is built with `httpx.RouterSpec{App: app}`. A router can also be
given a style directly with `RouterSpec.Style`.

## `plain`

The result is the body. Errors are *problem details*, the format the RFC 9457 standard defines for HTTP errors,
with the content type `application/problem+json` and one extra member, `code`:

```json
{"id":"c1","title":"hello"}
```

```json
{"type":"about:blank","title":"Not Found","status":404,"detail":"no contract with that id","code":"ERR_NOT_FOUND"}
```

## `dx`

The DX platform's envelope and `urn:dx` error types, byte for byte as on `dev`. It is also what a router renders
when no style is set, so existing services are unchanged.

## `envelope`

Fixed fields of your choosing around every response, and errors with your own key names. Everything is set in
config:

```yaml
stack:
  api: envelope
api:
  success:
    fields: {status: SUCCESS}    # added to every successful response
  error:
    fields: {status: FAILED}     # added to every error
    code: error                  # key for the error code
    message: message             # key for the message
```

With that configuration:

| Handler returns | Response |
|---|---|
| an object | `{"id":"c1","price":10,"status":"SUCCESS"}` (the object's fields, plus the fixed ones) |
| a list | `{"result":["a","b"],"status":"SUCCESS"}` |
| a page | `{"items":["a"],"pagination":{"page":1,"size":1,"totalCount":3,…},"status":"SUCCESS"}` |
| nothing | `{"status":"SUCCESS"}` |
| an error | `{"error":"CONTRACT_NOT_FOUND","message":"no contract with that id","status":"FAILED"}` |
| a validation error | `{"error":"ERR_VALIDATION","message":"bad input","details":["price: must be positive"],"status":"FAILED"}` |

The other key names can be changed too:

| Setting | Default | Holds |
|---|---|---|
| `api.success.result` | `result` | a result that is not an object; set it to always wrap, e.g. `data` |
| `api.success.items`, `api.success.pagination` | `items`, `pagination` | a page's rows and its position |
| `api.error.code`, `api.error.message`, `api.error.details` | `code`, `message`, `details` | the error's parts |
| `api.error.status` | (not sent) | set a key name to send the HTTP status in the body too |

A fixed field with the same name as one of these keys is refused at start-up.

## Your own error codes

`errors.Define` names an error code of the application, with its HTTP status, once, at start-up:

```go
var ContractNotFound = errors.Define("CONTRACT_NOT_FOUND", http.StatusNotFound)

// in a handler
return contract{}, errors.New(ContractNotFound, "no contract with that id")
```

Every style then answers with that status; `plain` and `envelope` also show the code. Defining a code the platform
already uses, or the same code with two statuses, stops the program at start-up.
