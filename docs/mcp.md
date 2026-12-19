# MCP

`/mcp` is a streamable HTTP MCP server. It replaced the in-app copilot. Sign-in is OAuth only. A client discovers the protected-resource and authorization-server metadata, registers at `/oauth/register`, and starts at `/oauth/authorize`, which sends the browser to the frontend's `/oauth/consent` page. A signed-in admin approves there with their WorkOS session, the page posts to `/oauth/authorize/decision`, and the client exchanges the code with PKCE at `/oauth/token`. Access tokens start with `mcp_`, expire, and refresh. The settings page lists connected clients, and `DELETE /auth/mcp-tokens/{id}` revokes one. An MCP token cannot approve OAuth requests, manage connected clients, or delete the account.

The personal tokens once minted at `POST /auth/mcp-tokens` are retired: that route is gone, the migration `20261215190000_retire_personal_mcp_tokens` revokes any that remain, and a token without an OAuth client is refused.

Two tools are exposed:

- `search` matches words against method, path, operation id, summary, and parameters in the live OpenAPI document. It returns articles, pages, projects, sources, and storage operations, including parameters and request or response schemas. It does not call the API. The default limit is 10 and the maximum is 25.
- `execute` runs a short async JavaScript snippet. The snippet is an async function body: `await blog.request({ method, path, query, body })` and return a JSON value. `blog.request` dispatches in-process to one of those same routes and returns `{ status, body }`, using the caller's bearer token. `console.log` comes back with the result. Other routes, network, files, timers, and imports are unavailable. A thrown error, a disallowed path, a timeout, or a limit is a tool error.

Auth, insights, workers, task runs, and `/agent` are excluded.

`PUBLIC_API_URL` and `PUBLIC_APP_URL` configure the OAuth callback and return origins. Local Compose sets both to the local frontend and API.

The MCP endpoint accepts any valid HTTP host, including proxy aliases. This disables rmcp's host-based DNS rebinding protection. Every request still requires an OAuth access token. The API logs the requested host, user agent when present, and HTTP status. Treat the host and user agent as client-supplied diagnostics.

## Demo harness

[`scripts/mcp-demo.sh`](../scripts/mcp-demo.sh) starts the same test-profile Postgres and MinIO services, migrates a separate `blog_mcp_demo` database with the local `migrate` binary, and runs `blog-backend` against the local fixture process. The script seeds `mcp-demo@example.com` / `McpDemoPass123!` as the admin through the local seed binary, since registration no longer sets a password. The script signs in over OAuth the way a client would (register, approve as the seeded admin, exchange the code with PKCE), then writes a project-scoped [OpenCode](https://opencode.ai) config in its own workspace. It does not edit `~/.config/opencode`. That config registers `http://127.0.0.1:8080/mcp` as a remote MCP server (`oauth: false` because the script already holds the OAuth access token, `Authorization: Bearer {env:BLOG_MCP_TOKEN}`, `codemode: false`, `protocol: "legacy"`). `codemode: false` puts the server's `search` and `execute` tools on the model's tool list as `blog_search` and `blog_execute`.

The script installs OpenCode CLI 2.4.2 (`@opencode/cli`) when that version is not already on `PATH` or in its cache, starts a private `opencode serve` in that workspace, and runs `opencode run --format json` against it on [`scripts/mcp-demo-prompt.txt`](../scripts/mcp-demo-prompt.txt). That prompt states the outcomes and does not include paths or code: search the API, write two drafts on a theme, list them, revise one, edit the page `mcp-demo-desk`, upsert `https://example.test/mcp-demo-harbor` twice, attach two sources, list storage, and try to read the current user. The script then reads those rows back through the REST API and exits non-zero if any check fails.

`MCP_DEMO_MODEL` is required, in `provider/model` form, and is passed to `opencode run --model`. There is no default. OpenCode reads the provider credential from the environment. Any OpenCode provider works: OpenAI, another lab, or an open-source model behind an OpenAI-compatible endpoint. The script does not set a provider, a base URL, or an API key.

```bash
MCP_DEMO_MODEL=openai/gpt-6.1-sol ./scripts/mcp-demo.sh
MCP_DEMO_MODEL=anthropic/claude-sonnet-5-5 ./scripts/mcp-demo.sh
```

An unset `MCP_DEMO_MODEL` exits non-zero. `MCP_DEMO_CLIENT=1` skips OpenCode, does not require a model, and runs the scripted MCP client in [`scripts/mcp-demo.mjs`](../scripts/mcp-demo.mjs). That path does not write an OpenCode transcript. The script is not part of CI.

Logs and, when `asciinema` is installed, a cast of the run go to `tmp/mcp-demo`. Set `MCP_DEMO_ARTIFACT_DIR` to write them somewhere else. `MCP_DEMO_NO_RECORD=1` skips the cast. `agg` renders a gif from the cast, and `ffmpeg` makes an mp4 from that gif.

## Editing articles and images

Every article has a draft copy and a published copy.

- `POST /blog/articles/{slug}/update` writes the draft and saves a draft version. The live page, its hero image, and its URL do not change. Signed-out readers only ever get the published copy from the article endpoints, so an unpublished edit stays private. Tags are shared by both copies and change right away.
- `POST /blog/articles/{slug}/publish` copies the draft over the published copy and records a published version. If the draft title changed, the slug moves to match it at this point.
- `GET /blog/articles/{slug}/versions` lists versions, and `POST /blog/articles/{slug}/revert/{versionId}` puts an old version back into the draft.

`execute` only sends JSON, so it cannot post a file to `/storage/upload`. Two routes get images in, and both go through `StorageService::put_recorded_with_metadata`, so each upload gets its web and preview renditions and blurhash:

- `POST /storage/import` with `{ url, key, alt_text?, description?, tags?, classify? }` downloads a public http(s) image (8 MB at most, no private network targets). If `key` has no extension, one is added from the image type.
- `POST /storage/upload-links` with `{ key, alt_text?, description?, tags?, classify? }` returns `upload_url`, valid for 15 minutes. A shell on the agent's machine sends the file with `curl -F file=@figure.png "$upload_url"`, and no Authorization header is needed. The link is stateless: it is HMAC-signed with a key derived from `AUTH_SECRET` and carries the key, account, and optional prefilled metadata / `classify` flag (which can also be supplied as multipart fields on the upload). It can be reused until it expires, and every use overwrites the same key.

Metadata & classification contract for agents:

- **Visual agents** (can inspect the image): prefill `alt_text` (short), `description` (1–2 sentences), and `tags` (3–6 lowercase tags). The server stores them immediately and queues an embedding-only background job without invoking its own vision classifier.
- **Non-visual agents** (cannot inspect the image): pass `classify: true`. The server runs its own vision classifier asynchronously in the background to populate any missing slots and compute the search embedding.

Both return the same body as `/storage/upload`. Put the returned `url` in the article markdown, or pass it as `image_url` (or the returned `id` as `image_upload_id`) in the update body to change the hero image.
