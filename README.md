# Blog

CMS for the blog at [kevingil.com](https://kevingil.com), and the MCP server an external agent uses to edit it.

React serves the public site and the dashboard. Axum serves the API. PostgreSQL holds articles, pages, projects, and sources. Object storage holds uploads. The in-app copilot is gone. An agent connects to `/mcp` and edits through `search` and `execute`. Article generation, insights, OAuth, and the worker-status websocket stay in the API.

## Run locally

Docker Compose starts PostgreSQL 17.4 with pgvector, Diesel migrations, a seed author, MinIO, deterministic OpenAI/Groq/Exa fixtures, the API, and the frontend. No API keys.

```bash
docker compose up --build
```

- Frontend: <http://localhost:3000>
- API: <http://localhost:8080>
- Health: <http://localhost:8080/health>
- Swagger UI: <http://localhost:8080/swagger>
- OpenAPI: <http://localhost:8080/api/openapi.json>
- MinIO console: <http://localhost:9001>

Sign in as `ada@example.test` / `VerifyStack123!`. The seed publishes `verification-note`.

A machine without Docker, including an agent sandbox, installs the engine and brings the same stack up with the scripts in `.agents/`:

```bash
bash .agents/install.sh
bash .agents/start.sh
```

[AGENTS.md](AGENTS.md) is the setup and test entry point. Native backend and frontend commands, and the env profiles, are in [env/README.md](env/README.md).

## MCP

`/mcp` signs in with OAuth only: a client registers, an admin approves it in the browser, and the client gets an access token for that resource. There are no personal tokens to paste. `search` finds articles, pages, projects, sources, and storage operations in the OpenAPI document. `execute` runs a short async JavaScript snippet whose `blog.request` calls one of those routes in-process. The demo harness, OAuth flow, and the OpenCode config are in [docs/mcp.md](docs/mcp.md).

![OpenCode transcript searching the blog API and creating a draft](docs/images/mcp-code-mode-opencode.png)

OpenCode, connected to the blog MCP, searches the API and writes JavaScript in `blog_execute` to list drafts and create a new draft. The model was GPT-6 Luna, running against a local backend.

## Tests

The local harness is the Compose `test` profile: a separate `blog_test` database, MinIO, and the fixture service. It does not connect to production Supabase.

```bash
docker compose --profile test run --build --rm test
```

`./scripts/test-rust.sh` is that matrix on the host. `make test-docker` is the Compose entry. Insight cases and the Go/Rust parity harness (`docker-compose.parity.yml`) are separate. Commands are in [AGENTS.md](AGENTS.md). [`scripts/mcp-demo.sh`](scripts/mcp-demo.sh) drives `/mcp` outside CI.

## Deploy

The API is the Fly app `kevingil-blog`. The frontend is a Cloudflare Worker for <https://kevingil.com>. Production reuses the existing Supabase database and R2 bucket. The release command, TLS certificate, and Diesel adoption steps are in [docs/deploy.md](docs/deploy.md).

## Layout

Dependencies point inward. Production dependencies are assembled once in `backend/src/bootstrap.rs`:

```text
api (Axum DTOs, handlers, OpenAPI)
  -> core (domain services and consumer-owned ports)
       <- database (Diesel/PostgreSQL)
       <- integrations (OpenAI, Exa, S3, fetch/extract)

bootstrap -> AppState -> typed FromRef substates
```

Axum routes and the OpenAPI document share one Utoipa path. Generate the frontend client from that document, and do not edit `frontend/src/client/` by hand:

```bash
./scripts/generate-client.sh
node ./scripts/verify-openapi-contracts.mjs
```
