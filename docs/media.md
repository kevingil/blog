# Media: uploads, renditions, and delivery

The uploads browser and editor image picker list and sort `upload_files`. Postgres is the inventory (name, folder, byte size, `created_at`). Object bytes stay in the bucket (R2 in production, MinIO locally). The browser does not call ListObjects. Files are newest-first by `created_at`. Folders come from `directory_path` and are ordered by name.

Readers load images from `https://kevingil.com/media/<key>`. Article covers and body images keep their stored URLs until the URL pass below rewrites them.

## Three renditions, one blurhash

Every raster upload keeps up to three files. All of them share the row's single `blurhash`, so the placeholder in a grid and on a published page is the same.

| Rendition | Object key | Size | Used for |
| --- | --- | --- | --- |
| original | `<key>` | as uploaded (HEIC is converted to JPEG first) | "Open full image" and downloads only |
| web | `.variants/web/<key>` | long edge 1600px | article hero and body, about page, project detail, uploads dialog |
| preview | `.variants/preview/<key>` | long edge 480px | article rows, dashboard article and project lists, uploads grid and table, image picker, project cards |

- Opaque images are re-encoded as JPEG (quality 82). Images with real transparency stay PNG.
- A rendition is not written when the original is already within its size and under 200 KB, or when the re-encode would be larger than the original. GIFs (animation) and SVGs keep only the original.
- `upload_files` records each rendition in `web_*` and `preview_*` columns (key, content type, byte size, width, height) and stamps `variants_generated_at`. A NULL rendition means "use the next larger one".
- `.variants/` is not a folder in the uploads browser. Renditions are columns on the original row.

The API exposes the renditions on every `ImageAsset` (`url`, `web_url`, `preview_url`, `blurhash`, `width`, `height`) and on storage listings and upload responses. `preview_url` already falls back to `web_url`. The frontend picks with `previewSrc`, `webSrc`, and `originalSrc` in `frontend/src/lib/media.ts`, each falling back to the next larger rendition.

Article bodies are markdown with the original URL. The article API returns `body_images` for every library image in the body; the public article page swaps each `<img>` to its web rendition and wraps it in a link to the original (`optimizeBodyImages`).

### Where renditions are made

`StorageService::put_recorded` is the single write path for uploads: the dashboard uploader, the about page profile image, project images, imported external article images, and generated images all go through it. It decodes the image once on a blocking thread (one decode at a time, because the API machine has 256 MB), builds the blurhash and both renditions, writes the original and the renditions, and upserts the row.

`StorageService::generate_blurhash` (the dashboard's "Generate blurhash" action and the backfill) re-reads an original and rebuilds the blurhash and renditions. Deleting a file deletes its renditions; renaming a folder moves them.

## Delivery through the site

The frontend Worker (`frontend/worker/index.js`) has the production bucket bound as `MEDIA` (`frontend/wrangler.jsonc`) and runs first for `/media/*`. It reads the object from R2, sets the content type, ETag, and `Cache-Control` (a day in the browser, a week at the edge), stores the response in the zone cache, answers `If-None-Match` with 304, and supports `Range`. Adding `?download` returns the original as an attachment and is not cached.

This replaces the `pub-….r2.dev` URL, which Cloudflare rate-limits, does not cache, and documents as not meant for production.

Production settings once the Worker is deployed:

| Setting | Value |
| --- | --- |
| `S3_URL_PREFIX` (Fly) | `https://kevingil.com/media` |
| `VITE_PUBLIC_S3_URL_PREFIX` (Cloudflare build) | `https://kevingil.com/media` |

Local development keeps MinIO's `http://localhost:9000/blog` prefix; renditions are still written there.

## Public and private

The bucket stays public in practice: everything uploaded today is for the public blog. Two rules keep room for a private gallery:

- The Worker refuses keys under `private/` (404). A private gallery stores its files there and serves them through an authenticated API route instead.
- After the URL backfill, nothing should point at `pub-….r2.dev`. At that point turn off the bucket's r2.dev public access (R2 → `blog` → Settings → Public access), so the Worker is the only public path and `private/` is actually private.

A later step can narrow the public surface further, for example serving only web and preview renditions of images referenced by published content and moving originals behind the API. The `upload_file_refs` table already records which pages and articles use each upload.

## Backfill

`backend/src/bin/backfill_media.rs` (`backfill-media`) is a one-off tool. It is not part of the API, the Fly release command, or CI. Run it by hand from a workstation with production credentials, after the migration `20261215120000_upload_variants` has been applied and the Worker is serving `/media/*`. Every pass is a dry run unless `--apply`, and every pass is safe to repeat.

### Inventory (required before the uploads browser is complete)

`--pass inventory` lists the bucket and inserts one `upload_files` row for each object that does not already have one. It skips `.variants/`. It does not download objects, and it does not write or delete anything in the bucket. An existing row is left unchanged, including its blurhash, renditions, byte size, and `created_at`. A new row copies the object's R2 last-modified time into `created_at`, so the library keeps that order, and uses `S3_URL_PREFIX` as its public URL.

Run this against production before you deploy the API that lists from Postgres, or immediately after, before you use the uploads browser. Until it has run, the browser shows only rows already in `upload_files`.

`env/production.env` (copied from `env/production.env.example`) needs the production `DATABASE_URL` and the R2 credentials for the Fly app `kevingil-blog`. The bucket name and endpoint are the `S3_BUCKET` and `S3_ENDPOINT` values in `fly.toml` (`blog`, and the Cloudflare R2 S3 API endpoint). `S3_URL_PREFIX` stays `https://kevingil.com/media`.

```bash
run() { ./scripts/with-env.sh env/production.env \
  cargo run --release --locked --manifest-path backend/Cargo.toml --bin backfill-media -- "$@"; }

run --pass inventory                 # Preview counts. Inserts nothing.
run --pass inventory --limit 5 --apply   # Record five missing objects and check the uploads browser.
run --pass inventory --apply         # Record the rest. Safe to repeat.
```

`--key-prefix images/` limits the listing to one folder. Ctrl-C stops after the current row; run the same command again to continue. `--pass all` does not include this pass.

The URL and rendition passes below are unchanged. Inventory does not replace them: it only fills in rows for objects the database does not know about yet.

```bash
# env/production.env (from env/production.env.example) with the production
# DATABASE_URL and S3_* values, and S3_URL_PREFIX=https://kevingil.com/media
run() { ./scripts/with-env.sh env/production.env \
  cargo run --release --locked --manifest-path backend/Cargo.toml --bin backfill-media -- "$@"; }
OLD=https://pub-77540a26e0ed46cb9cd842883ee82a7f.r2.dev

run --old-prefix "$OLD"                          # 1. Preview both passes and review the counts.
run --pass urls --old-prefix "$OLD" --apply      # 2. Rewrite all matching URLs.
run --pass variants --limit 5 --apply            # 3. Check five images in the uploads browser.
run --pass variants --apply                      # 4. Process remaining images and check failures.
```

- `--pass urls` rewrites the legacy prefix to `S3_URL_PREFIX` in one transaction across `upload_files.public_url`, article, article version, page, and project image fields and markdown bodies, `account.profile_image`, `organization.logo_url`, and `imagen_request.output_url`. Pass `--old-prefix` once per legacy prefix.
- `--pass variants` lists the whole bucket (skipping `.variants/`), and for each image without renditions builds the blurhash and renditions and records them. Images uploaded before `upload_files` existed get a row. `--force` rebuilds everything, `--key-prefix` narrows to one folder, `--limit` stops early. Ctrl-C stops after the current image.
- Run the URL pass first so stored article URLs match the new upload URLs when the variants pass links images to articles. `--limit` only applies to variants.

Rollback: the URL pass can be reversed by running it again with the prefixes swapped (`--old-prefix https://kevingil.com/media` and `S3_URL_PREFIX=https://pub-….r2.dev`). Renditions are extra objects and columns; leaving them in place is harmless.
