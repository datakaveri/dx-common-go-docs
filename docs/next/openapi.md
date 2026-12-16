---
title: OpenAPI documents and request checks
description: platform/http/openapi lets the router serve a service's OpenAPI document and check every request against it, with refusals shaped like every other error and worded through a library-neutral Failure.
---

# OpenAPI documents and request checks

:::caution[Next-gen SDK: in development on `dev-next`]
This page describes dx-common-go's `dev-next` branch, not `dev`. Services on `dev` still use the APIs in the rest of
this site. See [Next-gen SDK](index.md) for what `dev-next` is and how to build against it.
:::

An **OpenAPI document** is a file (YAML or JSON) that describes an HTTP API: its paths, the parameters each one takes,
and the shape of the request and response bodies. A service that has one can use it for two things:

- **serve it**, so people and tools can read the API (`/docs/openapi.json`, and an interactive Swagger UI page);
- **check requests against it**: a request whose parameters or body do not match the document is refused with a 400
  before any handler runs.

`platform/http/openapi` is the platform home for both. It replaces the legacy `openapi` package, which stays until the
legacy tree is deleted ([roadmap](roadmap.md), Phase 6).

## Using it

Load the document once at start-up and give it to the router:

```go
import (
    httpx "github.com/datakaveri/dx-common-go/platform/http"
    "github.com/datakaveri/dx-common-go/platform/http/openapi"
)

doc, err := openapi.Load(specBytes) // or openapi.LoadFile("openapi.yaml")
if err != nil {
    return nil, err // a document that is not valid OpenAPI 3 stops the service here
}

handler := httpx.NewRouter(httpx.RouterSpec{
    Base:     "/",
    OpenAPI:  doc.Mount(openapi.FromConfig(cfg.OpenAPI)),
    DocsPath: cfg.OpenAPI.SwaggerUIPath,
    // … App, Auth, Middleware as before
}, routes)
```

`FromConfig` reads the `openapi:` block that every service's config already has:

| Config key | Option | What it does |
|---|---|---|
| `swagger_ui_enabled` | `SwaggerUI` | Serve the Swagger UI page at `DocsPath` (default `/docs`). `DocsPath` + `/openapi.json` is always served. |
| `validate_requests` | `ValidateRequests` | Refuse a request that does not match the document with a 400. |
| `validate_responses` | `ValidateResponses` | Turn a JSON response that does not match the document into a 500. A gate for development and CI: the response is held in memory until it is checked. Streams and non-JSON responses pass unchecked. |
| `swagger_ui_path` | (`RouterSpec.DocsPath`) | Where the document and page are served. |

Some requests are never checked: health probes (`/health`, `/healthz`, `/ready`, `/live`), and any request the
document has no route for (the router answers it as usual, normally with a 404).

### Formats the OpenAPI standard does not define

A `format` the OpenAPI standard does not define, such as `format: uuid`, is **not checked** unless the service says
what it means. Give it a regular expression once, before the document is loaded:

```go
func init() {
    openapi.DefineStringFormat("uuid",
        `^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
}
```

A value that does not match is refused like any other broken rule: a `Failure` of kind `KindInvalid` whose
`Rule.Keyword` is `format`. The definition holds for the whole program (every document it loads), so define it at
start-up and never while requests are being checked. A pattern that is not a valid regular expression stops the
program at once, so the mistake shows up on the first start. dx-registry-go uses it for its ACL server ids.

### What a refusal looks like

The router writes the 400 through its normal error path, so a service's `ProblemWriter` or
[response style](response-styles.md) shapes it like every other error. With the `dx` style:

```text
GET /orders?page=0          (the document says page is an integer, minimum 1)

400 application/json
{"type":"urn:dx:as:InvalidParamValue","title":"Bad Request","detail":"request validation failed",
 "errors":["query parameter \"page\": number must be at least 1"]}
```

`errors` names the part of the request that failed. It is built from the document and fixed phrases only, so it
never contains a value the client sent: a body may hold a password.

### Moving from the legacy package

| Before (`dx-common-go/openapi`) | Now (`platform/http/openapi`) |
|---|---|
| `NewLoaderFromBytes(b)` / `NewLoader(path)` | `Load(b)` / `LoadFile(path)` |
| `ValidationMiddleware(loader, cfg)` added to `RouterSpec.Middleware` by hand | `RouterSpec.OpenAPI: doc.Mount(opts)`: the router adds it, after the service's middleware |
| `RouterSpec.Docs: Handler(loader, cfg)` | nothing: the router mounts the docs from `RouterSpec.OpenAPI` (a `Docs` the service sets still wins) |
| `Config.ValidationDetail func(error) string` | `Options.Detail func(Failure) string` (below) |
| `ServeUIGin` | not carried over: services leave gin in Phase 5 |

A service that moves sees the same answers: with the default wording, the status, `Content-Type` and body bytes are
those of the legacy middleware. A test in dx-common-go (`openapi/parity_test.go`) sends the same requests through
both, with and without a service `ProblemWriter`, a wording hook and response checks, and compares the bytes.

## Wording the 400: `Failure`

A service that replaces an older system may have to word the 400 the way that system did. `Options.Detail` does
that. It receives a **`Failure`**, a plain description of what was wrong, and returns the detail text. An empty
result keeps the default, `request validation failed`.

```go
opts := openapi.FromConfig(cfg.OpenAPI)
opts.Detail = func(f openapi.Failure) string {
    if f.Kind == openapi.KindMalformed {
        return fmt.Sprintf("%s parameter %q must be a whole number", f.In, f.Name)
    }
    return "" // keep the default for everything else
}
```

With that hook, `GET /orders?page=abc` gets `"detail":"query parameter \"page\" must be a whole number"`.

| Field | Meaning |
|---|---|
| `In`, `Name`, `Type` | Where it failed: `query`, `path`, `header`, `cookie` or `body`; the parameter's name and declared type (empty for the body). |
| `Kind` | `KindMissing` (required and absent), `KindEmpty` (`?page=`), `KindMalformed` (cannot be read as its type; `Value` holds the text), `KindInvalid` (breaks a rule; see `Rule`), `KindContentType` (`ContentType` holds the one sent), `KindNotJSON` (`Line`, `Column`, `EndOfInput` say where), `KindOther`. |
| `Rule` | For `KindInvalid`: the JSON Schema `Keyword` (`required`, `enum`, `pattern`, `minimum`, `additionalProperties`, …), the `Path` to the value inside the body (`roles`, `0`, `role`), the missing or forbidden `Property`, and the schema's limits. |

`Value` is the only text in a `Failure` that comes from the request, and only for a parameter that could not be
read as its type. Nothing from a body is ever copied into it.

### Why a `Failure` and not the library's errors

The checking is done by an open-source OpenAPI library. Under the legacy package, a service that wanted its own
wording received the library's error and had to read the library's error types to find out what was wrong. That
tied the service to the library: replacing or upgrading it meant changing the service.

`Failure` holds the same information in the SDK's own types. The SDK translates the library's errors into it, so the
library can change without any service noticing. dx-user-go's Java-compatible wording moved from the library's types
to `Failure` without a single answer changing in its tests, and the service no longer imports the library.

The router side follows the same rule. `RouterSpec.OpenAPI` is a small interface, so `platform/http` itself does not
import the library either: a service without an OpenAPI document does not build it in.

## How it was checked

- The parity test above: same status, `Content-Type` and body bytes as the legacy middleware in four set-ups.
- Each `Failure` kind and rule is tested against real refusals from a sample document, including nested body fields,
  `oneOf` matching more than one shape, and JSON errors with line and column.
- A test sends a secret in request bodies that fail in three ways (a broken rule, a pattern mismatch, broken JSON)
  and checks that it appears neither in the response nor in the `Failure`.
- dx-user-go moved to it on `dev-next`; all of its tests pass, including every Java-worded 400.
- Every service on `dev` still builds and passes its tests against `dev-next`.

One answer changed in dx-user-go, on purpose: a body property the schema does not allow now gets the Java wording
(`contains a property that is not allowed`). Before, the library reported that case under another keyword, so the
service could not recognise it and fell back to a generic text.
