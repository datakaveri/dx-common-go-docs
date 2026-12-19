---
title: "Quick start: a JSON API on PostgreSQL"
description: A complete JSON API on PostgreSQL in about 90 lines, with no DX knowledge needed. The SDK supplies the database, migrations, logging, health checks, metrics and shutdown.
---

# Quick start: a JSON API on PostgreSQL

:::caution[Next-gen SDK: in development on `dev-next`]
This page describes dx-common-go's `dev-next` branch, not `dev`. Services on `dev` still use the APIs in the rest of
this site. See [Next-gen SDK](index.md) for what `dev-next` is and how to build against it.
:::

This builds a small notes API: create a note, read one, list them. Nothing in it is specific to the DX platform.
You write the table, the handlers and the routes. The SDK runs the rest: it reads the configuration, connects to
PostgreSQL, applies your migrations, writes structured logs, serves `/healthz/live`, `/healthz/ready` and
`/metrics`, and shuts down cleanly when asked to stop.

The complete program is `examples/quickstart` in the dx-common-go repository. It is its own standalone Go module
(`examples/quickstart/go.mod`) requiring **only** the core `github.com/datakaveri/dx-common-go` module — zero AWS SDK,
Elasticsearch, RabbitMQ, Redis, Testcontainers, Gin, or Zap dependencies enter its `go.mod` or `go.sum`. Heavy
infrastructure drivers live in opt-in nested modules under `drivers/{s3,elastic,amqp,redis}` (see
[ADR-0007](decisions/0007-nested-driver-modules.md)).

## 1. The table

Migrations are plain SQL files, numbered, each with an `.up.sql` and a `.down.sql`:

```sql title="migrations/0001_notes.up.sql"
CREATE TABLE IF NOT EXISTS notes (
    id         TEXT PRIMARY KEY,
    title      TEXT NOT NULL,
    body       TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

```sql title="migrations/0001_notes.down.sql"
DROP TABLE IF EXISTS notes;
```

## 2. The program

```go title="main.go"
package main

import (
	"context"
	"crypto/rand"
	"embed"
	"net/http"
	"time"

	"github.com/datakaveri/dx-common-go/platform/bootstrap"
	"github.com/datakaveri/dx-common-go/platform/config"
	dxsql "github.com/datakaveri/dx-common-go/platform/database/sql"
	"github.com/datakaveri/dx-common-go/platform/errors"
	httpx "github.com/datakaveri/dx-common-go/platform/http"
	"github.com/datakaveri/dx-common-go/platform/profile"
)

//go:embed migrations/*.sql
var migrations embed.FS

// Config is the platform's settings; add your own fields beside Base.
type Config struct {
	config.Base `mapstructure:",squash"`
}

type note struct {
	ID        string    `db:"id" json:"id"`
	Title     string    `db:"title" json:"title"`
	Body      string    `db:"body" json:"body"`
	CreatedAt time.Time `db:"created_at" json:"createdAt"`
}

func main() {
	bootstrap.Run(bootstrap.Spec[Config]{
		Name:    "quickstart",
		Profile: profile.Plain(), // PostgreSQL, plain JSON, standard errors
		Deps: func(*Config) bootstrap.Deps {
			return bootstrap.Deps{Migrations: bootstrap.Migrations(migrations, "migrations", "schema_migrations_quickstart")}
		},
		Wire: func(_ context.Context, app *bootstrap.App[Config]) (http.Handler, error) {
			notes := dxsql.NewRepo[note](app.Database(), dxsql.WithTable[note]("notes"))
			api := &api{notes: notes}
			return httpx.NewRouter(httpx.RouterSpec{Base: "/api", App: app},
				httpx.Routes("/notes",
					httpx.POST("", httpx.Handle(api.create), httpx.Public()),
					httpx.GET("", httpx.Handle(api.list), httpx.Public()),
					httpx.GET("/{id}", httpx.Handle(api.get), httpx.Public()),
				)), nil
		},
	})
}

type api struct{ notes *dxsql.Repo[note] }

type newNote struct {
	Title string `json:"title"`
	Body  string `json:"body"`
}

func (a *api) create(ctx context.Context, in newNote) (httpx.Created[note], error) {
	if in.Title == "" {
		return httpx.Created[note]{}, errors.Validation("title is required")
	}
	n, err := a.notes.Insert(ctx, map[dxsql.Column]any{"id": rand.Text()[:12], "title": in.Title, "body": in.Body})
	return httpx.Created[note]{Value: n}, err
}

func (a *api) list(ctx context.Context, _ httpx.None) ([]note, error) {
	return a.notes.All().Order(dxsql.Desc("created_at")).Limit(100).Find(ctx)
}

type byID struct {
	ID string `path:"id"`
}

func (a *api) get(ctx context.Context, in byID) (note, error) { return a.notes.Get(ctx, in.ID) }
```

What each part does:

- **`Profile: profile.Plain()`** picks the *plain* profile: PostgreSQL is on, responses are plain JSON, and errors
  follow the RFC 9457 standard for HTTP error bodies. See [The stack](stack.md) for what a profile is.
- **`Deps.Migrations`** hands the embedded SQL files to the SDK, which applies the ones not yet applied, in order,
  and records them in the table `schema_migrations_quickstart`.
- **`Wire`** runs once at start-up, after the database is connected. It builds the handlers and returns the router.
  `app.Database()` is the connection pool.
- **`dxsql.NewRepo`** gives typed access to one table: the struct's `db` tags name the columns.
- **`httpx.Handle`** turns a function `func(ctx, Input) (Output, error)` into an HTTP handler. The SDK fills the
  input from the request body, the path (`path:"id"`) and the query string (`query:"q"`), and writes the output as
  JSON. `httpx.Created` answers 201. A returned error becomes the right status code: a missing row is 404,
  `errors.Validation` is 400.
- **`httpx.Public()`** marks a route that needs no login. Routes without it require an authenticated caller.

## 3. The configuration

```yaml title="config.yaml"
server:
  port: 8080

# Apply migrations at start-up. In production, let one job own this.
schema_mode: migrate

postgres:
  dsn: postgres://postgres:postgres@localhost:5432/postgres?sslmode=disable
```

Every key can also come from an environment variable: upper case, with `_` for `.`, for example `POSTGRES_DSN`,
`SERVER_PORT` or `LOG_LEVEL`.

## 4. Run it

```bash
POSTGRES_DSN="postgres://postgres:postgres@localhost:5432/postgres?sslmode=disable" go run .
```

```bash
curl -X POST localhost:8080/api/notes -d '{"title":"hello"}'
# {"id":"MVANQGGVZB4F","title":"hello","body":"","createdAt":"2026-12-11T15:56:38.339789+05:30"}

curl localhost:8080/api/notes
# [{"id":"MVANQGGVZB4F","title":"hello","body":"","createdAt":"2026-12-11T15:56:38.339789+05:30"}]

curl -i -X POST localhost:8080/api/notes -d '{}'
# HTTP/1.1 400 Bad Request
# Content-Type: application/problem+json
# {"code":"ERR_VALIDATION","detail":"title is required","status":400,"title":"Bad Request","type":"about:blank"}
```

The log shows what started and how long each step took:

```text
boot stage done  stage=config
stack            profile=plain running=["database: postgres","api: plain"]
migrations applied  table=schema_migrations_quickstart version=1
component started   kind=database driver=postgres
boot stage done  stage=wire
started          http=:8080
```

## Next

- Add a cache, object storage, search or events: turn them on in `config.yaml` and ask `app` for them. See
  [The stack](stack.md) and `examples/stack-tour`, which uses all of them.
- Change the shape of responses: [Response styles](response-styles.md).
