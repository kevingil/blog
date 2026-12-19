# Production deploy

The API is the Fly app `kevingil-blog` in `sjc`, one `shared-cpu-1x` Machine with 256 MB, defined in [`fly.toml`](../fly.toml). The image is the repository [`Dockerfile`](../Dockerfile). The frontend stays on Cloudflare Workers at `https://kevingil.com` and is not part of the Fly app. Production reuses the existing Supabase database and R2 bucket; it creates neither.

Fresh local databases migrate through Compose. This page is the production path. Schema fingerprints, the stamping transaction, and retry behavior are in the [adoption runbook](porting/MIGRATION_ADOPTION.md).

## Migrations

The production database already has the seven Goose migrations through `20260315000000`. Preserve those SQL bodies and version IDs. Stamp their Diesel ledger entries once, then apply the four newer Diesel migrations for connectors, skills, external article URLs, and upload records. Do not revert or replay the historical schema against this database.

[`scripts/pre-deploy.sh`](../scripts/pre-deploy.sh) runs as the Fly release command on every API deploy. It exits before migration if the initial schema fingerprint does not match or an existing Diesel ledger is missing baseline versions. Once adopted, subsequent deploys apply only pending migrations.

Deploy from the repository root:

```bash
flyctl deploy --remote-only --ha=false
```

Pushes to `main` run that same command from [`.github/workflows/fly-deploy.yml`](../.github/workflows/fly-deploy.yml). The workflow authenticates with the repository secret `FLY_API_TOKEN`, a deploy token limited to `kevingil-blog`. `--ha=false` keeps the single Machine. Without it, `flyctl deploy` creates a spare.

Production settings:

| Setting | Value |
| --- | --- |
| `DATABASE_URL` | Existing Supabase direct or session-pooled URL with TLS; not a transaction pooler (migrations hold a session advisory lock) |
| `AUTH_SECRET` | Existing signing secret. Still signs the bearer session issued after WorkOS login |
| `WORKOS_CLIENT_ID` | WorkOS AuthKit client id |
| `WORKOS_API_KEY` | WorkOS API key. Sent only as the code-exchange client secret |
| `WORKOS_REDIRECT_URI` | Frontend callback, for example `https://kevingil.com/login/callback` |
| `WORKOS_COOKIE_SECRET` | HMAC secret for the OAuth `state` value. At least 16 characters. This is not the bearer session |
| `WORKOS_API_BASE` | Optional WorkOS API origin. Defaults to `https://api.workos.com` |
| `PUBLIC_API_URL` | Fly secret, not `fly.toml`. Production is `https://api.kevingil.com`, without a trailing slash |
| `PUBLIC_APP_URL` | Fly secret, not `fly.toml`. Production is `https://kevingil.com`. `/oauth/authorize` sends the browser to `{PUBLIC_APP_URL}/oauth/consent`. Unset, the API uses `http://localhost:3000` |
| `ALLOWED_ORIGINS` | Public HTTPS frontend origins in `fly.toml` `[env]`, comma-separated |
| `VITE_API_BASE_URL` | Public HTTPS API origin baked into the frontend, without a trailing slash |
| `VITE_WS_URL` | Public API origin using `wss://`, followed by `/websocket` |
| `S3_URL_PREFIX`, `VITE_PUBLIC_S3_URL_PREFIX` | `https://kevingil.com/media`, served by the frontend Worker from the `blog` R2 bucket. See [media.md](media.md) |
| Other `S3_*`, provider API keys | Existing production credentials and bucket settings |

The image builds the API, migrator, stamper, and fingerprint diagnostic. Fly runs `/usr/local/bin/pre-deploy` before the new version serves traffic, then starts `/usr/local/bin/blog-backend`. Docker remains available for local Compose and migration diagnostics. Builds require PostgreSQL's `libpq` development library; runtime requires libpq and trusted CA certificates. HEIC uploads are converted to JPEG before storage. iPhone photos from iOS 18 need libheif 1.18 or newer; the image installs that `heif-convert` from bookworm-backports.

The API's async PostgreSQL pool supports TLS with certificate and hostname verification. Use `sslmode=require` in the production `DATABASE_URL` to prevent unencrypted connections. Supabase's shared session pooler on port `5432` provides IPv4 connectivity without its paid direct IPv4 add-on and supports the migration session lock. Copy the exact URL from Supabase's Connect dialog. Do not use the transaction pooler on port `6543`. Local PostgreSQL without TLS remains supported through its default `prefer` mode. The synchronous migration binaries use libpq, so verify API database connectivity as well as successful migrations during deployment.

## Supabase TLS certificate

Configure the Supabase root CA before deploying the API. The API loads system roots by default, which may not trust Supabase's database certificate chain. `scripts/fly-entrypoint.sh` writes the certificate before the server or the release command starts.

1. In the Supabase **blog** project, open **Database → Settings → SSL configuration → Download certificate**. Use the certificate supplied by that project. See [Supabase's SSL documentation](https://supabase.com/docs/guides/platform/ssl-enforcement).
2. Base64-encode the PEM, including the `BEGIN CERTIFICATE` and `END CERTIFICATE` lines, and set it as the Fly secret `SUPABASE_CA_CERT_B64`. The entrypoint decodes it to `/tmp/supabase-ca.crt` and sets `SSL_CERT_FILE`. `SSL_CERT_DIR` stays `/etc/ssl/certs` so the system roots remain available. Setting either variable overrides the TLS library's default certificate discovery.

If pre-deploy succeeds but the API exits with `error performing TLS handshake`, check this certificate configuration. The migration binaries use libpq, where `sslmode=require` normally encrypts without verifying the server certificate; the API's Rust TLS client verifies it. Successful migrations therefore do not prove the API trusts the server. After fixing trust, redeploy normally: the stamper skips recorded baseline versions and the migrator applies only pending versions. Do not reset the ledger or rerun historical SQL to fix a TLS error.

## Frontend

The public API origin is `https://api.kevingil.com`. `PUBLIC_API_URL` and `PUBLIC_APP_URL` are Fly secrets on `kevingil-blog`, set with `fly secrets set`, not entries in `fly.toml`. Production is `PUBLIC_API_URL=https://api.kevingil.com` and `PUBLIC_APP_URL=https://kevingil.com`. The dashboard MCP card reads the server URL from the API, which builds it from `PUBLIC_API_URL`. `/oauth/authorize` sends the browser to `{PUBLIC_APP_URL}/oauth/consent`. Bake the same API origin into the frontend `VITE_*` variables for the rest of the site. Use public hostnames, not internal service hosts. Frontend `VITE_*` values are public and baked into the build; rebuild it after changing them and configure its host to rewrite SPA deep links to `index.html`. Set `VITE_GA_MEASUREMENT_ID` in the Cloudflare build environment when the deployed site should load Google Analytics. The tag is omitted unless that value is a GA4 measurement ID, so local builds, Compose, and forks stay quiet. The login page sends everyone through the hosted AuthKit page, which lists whichever sign-in methods are enabled in WorkOS. The "Continue with Google" button needs Google OAuth configured in the production WorkOS environment with your own Google client credentials; until then WorkOS answers it with `{"message":"Not Found"}`.

The Cloudflare Workers frontend uses [`frontend/wrangler.jsonc`](../frontend/wrangler.jsonc) to serve Vite's `dist` directory with `assets.not_found_handling: "single-page-application"`. This serves `index.html` for direct navigation to React routes such as `/projects?page=1`. Requests under `/assets/*` run [`frontend/worker/index.js`](../frontend/worker/index.js) first, which returns 404 for a hashed file that no longer exists instead of `index.html`. A tab still running an earlier build then gets a load error for its missing route chunk, and `frontend/src/main.tsx` reloads the page once on Vite's `vite:preloadError` to pick up the current build. In Cloudflare Builds, use `frontend` as the root directory, `bun run build` as the build command, and `npx wrangler deploy` as the deploy command. Redeploy the frontend after changing this configuration.

Fly runs the release command before shifting traffic, so a migration failure blocks the new API deployment. Production never runs the local fixture seed. Existing accounts remain intact.

[`render.yaml`](../render.yaml) is retired. The production API is the Fly app above.
