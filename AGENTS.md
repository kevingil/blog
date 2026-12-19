# Agent Guide

This repository is the CMS for the blog and the MCP server an external agent uses to edit it. The stack is an Axum/Rust API, a React/Bun frontend, PostgreSQL 17.4 with pgvector, MinIO object storage, and a deterministic OpenAI/Exa/Groq fixture service, orchestrated with Docker Compose.

The in-app copilot is gone. Article generation, insights, OAuth, and the worker-status websocket stay. An agent edits articles, pages, projects, sources, and storage through `/mcp`: call `search`, then `execute`. See [docs/mcp.md](docs/mcp.md).

This file is the shared setup entry point (Cursor, Claude Code, Codex, and humans). Backend-specific rules live in `backend/AGENTS.md`. The short overview is `README.md`. Production deploy is [docs/deploy.md](docs/deploy.md). Image uploads, renditions, delivery, and the media backfill are in [docs/media.md](docs/media.md).

## Images

Postgres (`upload_files`) is the inventory and object storage holds the bytes. The uploads browser lists and sorts that table; it does not list the bucket. `backfill-media --pass inventory` records objects that are already in the bucket. Every raster upload keeps the original plus a `web` rendition (long edge 1600px) and a `preview` rendition (long edge 480px) under `.variants/<rendition>/<key>`, all sharing one blurhash. Write uploads through `StorageService::put_recorded` so renditions are made; never write image objects to the bucket directly. In the frontend, load `previewSrc` in grids and rows, `webSrc` on pages, and the original only when a reader opens or downloads it (`frontend/src/lib/media.ts`). Readers fetch from `https://kevingil.com/media/<key>` through the site Worker, not the bucket URL. Keys under `private/` are never served publicly.

## Run the whole stack

Prerequisite: a working Docker Engine with the daemon running.

```bash
docker compose up --build
```

- Frontend: <http://localhost:3000>
- API: <http://localhost:8080>
- Health: <http://localhost:8080/health>
- Swagger UI: <http://localhost:8080/swagger>
- MinIO console: <http://localhost:9001>

No real API keys are required. `docker-compose.yml` supplies safe local values for every setting (`DATABASE_URL`, `AUTH_SECRET`, `OPENAI_*`, `GROQ_*`, `EXA_*`, `S3_*`): the database and object store run locally, and all model/search calls hit the bundled `external-fixtures` service. The full product flow (auth, articles, AI search, insights, image generation) is exercisable offline.

## Bare VM without Docker (cloud agent sandboxes)

Some agent sandboxes boot without Docker installed or without the daemon running. Two idempotent helpers under `.agents/` bootstrap the host and start the stack. On a machine that already has a working Docker daemon they leave the host configuration untouched and simply build/run the stack.

```bash
bash .agents/install.sh   # install Docker Engine (if missing) + build images
bash .agents/start.sh     # ensure the daemon is up, bring the stack up, wait for health
```

`install.sh` is one-time host/dependency setup; `start.sh` is the per-boot command that launches the stack and fails if `/health` never comes up. `verify.sh` re-checks API, frontend, Postgres (`localhost:55432`), and MinIO.

## First-run author

`seed/verification.json` is project data, applied by the `seed` compose service after migrations when the database has no accounts. That file's author is inserted as `admin` and set as the public profile (`site_settings.public_user_id`).

The checked-in example signs in as `ada@example.test` / `VerifyStack123!` and publishes `verification-note`.

If that file is missing or has no `author`, the first account to sign in through WorkOS (or the first created through `POST /auth/register`) becomes `admin` and the public author. Registration takes a name and email only; the account has no password and links to the WorkOS user who first signs in with that verified email. After the first account, registration needs an admin's bearer token, and the accounts it creates stay `user`. Seed does not run again once any account exists. The seed author is the one local account that still has a password, for offline development.

Sessions are 30-day JWTs bound to the account's credential stamp (the `password_hash` column). `POST /auth/refresh` renews a live token, which the dashboard does on each load, and keeps the token's original `auth_time`. Linking an account to WorkOS replaces its password hash with a random `!workos:` stamp, which ends every earlier token; deleting the account does too. Password sign-in is refused for WorkOS-linked accounts. Deleting an account needs a sign-in from the last ten minutes and the typed email.

## Test

Local tests use the Compose `test` profile: a separate `blog_test` database on port `55433`, MinIO, and the fixture service. They do not reuse the dev `blog` database on port `55432`, and they do not connect to production Supabase.

The pinned Docker matrix:

```bash
make test-docker
# docker compose --profile test run --build --rm test
```

The same blocking matrix on the host. Copy the testing profile, start only the test dependencies, then run the script or one target:

```bash
cp env/testing.env.example env/testing.env
docker compose --profile test up -d \
  test-db test-migrate external-fixtures object-storage object-storage-init
./scripts/with-env.sh env/testing.env ./scripts/test-rust.sh blocking
./scripts/with-env.sh env/testing.env \
  cargo test --manifest-path backend/Cargo.toml --locked --test article_service
```

`./scripts/test-rust.sh blocking` runs the library tests and then each integration target named in that script, one at a time. Select the target that owns the change. `make test` is the same blocking script without the env wrapper, so the variables have to already be in the environment.

Insight cases are compiled and executed with the stack. CI reports those 11 cases separately because that subsystem is still in progress:

```bash
make test-insights
# ./scripts/test-rust.sh insights
```

The Go/Rust parity harness uses independent PostgreSQL 17.4 databases. It fetches the pinned [kevingil/blog-go](https://github.com/kevingil/blog-go) source as a Docker build context, so the reference implementation does not stay in this repository:

```bash
docker compose -f docker-compose.parity.yml up --build \
  --abort-on-container-exit --exit-code-from contract-tests contract-tests
```

[`scripts/mcp-demo.sh`](scripts/mcp-demo.sh) is the manual MCP harness. It is not part of CI. See [docs/mcp.md](docs/mcp.md).

Host-side tests that talk to the already-running dev stack, once rustc 1.92 and libpq are available:

```bash
TEST_DATABASE_URL=postgres://blog:blog@localhost:55432/blog \
TEST_S3_ENDPOINT=http://localhost:9000 \
  ./scripts/test-rust.sh blocking
```

`make run` starts the API with `cargo run --locked --bin blog-backend`. Native commands need the env profiles in [`env/README.md`](env/README.md).

## OpenAPI and generated client

```bash
./scripts/generate-client.sh
node ./scripts/verify-openapi-contracts.mjs
```

Generated files under `frontend/src/client/` are not edited by hand.
