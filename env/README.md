# Local environment profiles

The application itself reads ordinary process environment variables. The Fly app
`kevingil-blog` is the production source of those variables and does not read
files from this directory.

For local commands, copy only the profile you need:

```sh
cp env/local.env.example env/local.env
cp env/testing.env.example env/testing.env
cp env/production.env.example env/production.env
```

The resulting `*.env` files are ignored by Git and excluded from Docker build
contexts. The `*.env.example` files are the tracked configuration contract.

A native backend still needs the local database, fixtures, and object storage:

```sh
docker compose up -d db external-fixtures object-storage object-storage-init
```

Run a command with an explicit profile from the repository root:

```sh
./scripts/with-env.sh env/local.env \
  cargo run --manifest-path backend/Cargo.toml --locked --bin blog-backend
```

Profile selection is intentionally explicit. In particular, tests must use
`testing.env`; `production.env` must never define `TEST_DATABASE_URL`. The
Compose test profile provides the separate `blog_test` database expected by the
testing example:

```sh
docker compose --profile test up -d \
  test-db test-migrate external-fixtures object-storage object-storage-init
```

Profile files use shell-compatible `KEY=value` declarations. URL-encode special
characters in connection-string credentials. Do not put commands or other shell
code in a profile.

## Frontend

For a native frontend, install dependencies and start Vite from `frontend/`:

```sh
cd frontend
bun install --frozen-lockfile
bun run dev
```

Put browser-visible values in `frontend/.env`:

```env
VITE_API_BASE_URL=http://localhost:8080
VITE_WS_URL=ws://localhost:8080/websocket
VITE_PUBLIC_S3_URL_PREFIX=http://localhost:9000/blog
```

`VITE_GA_MEASUREMENT_ID` is optional. Leave it unset locally. Set it to a GA4
measurement ID (`G-…`) only in the production frontend build. The backend's
`PUBLIC_API_URL` and `PUBLIC_APP_URL` configure MCP OAuth callback and return
origins. Model endpoints in `local.env` point at the fixture service. Unset
model endpoints use the real OpenAI, Groq, and Exa APIs.

WorkOS AuthKit reads `WORKOS_CLIENT_ID`, `WORKOS_API_KEY`,
`WORKOS_REDIRECT_URI`, and `WORKOS_COOKIE_SECRET`. Leave all four unset to
keep password login as the only configured sign-in, or set all four together.
`WORKOS_API_BASE` is optional and defaults to `https://api.workos.com`.
