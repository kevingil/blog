# Media: uploads, renditions, and delivery

The uploads browser and editor image picker list files directly from object storage (R2 in production, MinIO locally). They show existing images even when Postgres has no matching `upload_files` row. Postgres adds the upload ID, dimensions, blurhash, and rendition URLs when available.

Existing article covers and body images can still load from their original URLs before backfill. Keep the old public bucket URL working until you have rewritten the stored URLs and verified that both covers and inline images load from `https://kevingil.com/media/<key>`.

## Three renditions, one blurhash

Every raster upload keeps up to three files. All of them share the row's single `blurhash`, so the placeholder in a grid and on a published page is the same.

| Rendition | Object key | Size | Used for |
| --- | --- | --- | --- |
| original | `<key>` | as uploaded (HEIC is converted to JPEG first) | "Open full image" and downloads only |
| web | `.variants/web/<key>` | long edge 1600px | article hero and body, about page, project detail, uploads dialog |
| preview | `.variants/preview/<key>` | long edge 480px | article rows, uploads grid and table, image picker, project cards |

- Opaque images are re-encoded as JPEG (quality 82). Images with real transparency stay PNG.
- A rendition is not written when the original is already within its size and under 200 KB, or when the re-encode would be larger than the original. GIFs (animation) and SVGs keep only the original.
- `upload_files` records each rendition in `web_*` and `preview_*` columns (key, content type, byte size, width, height) and stamps `variants_generated_at`. A NULL rendition means "use the next larger one".
- `.variants/` starts with a dot, so the uploads browser lists it as a hidden folder.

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

Local development keeps MinIO's `http://localhost:9000/blog` prefix; renditions are still written and listed there.

## Public and private

The bucket stays public in practice: everything uploaded today is for the public blog. Two rules keep room for a private gallery:

- The Worker refuses keys under `private/` (404). A private gallery stores its files there and serves them through an authenticated API route instead.
- After the URL backfill, nothing should point at `pub-….r2.dev`. At that point turn off the bucket's r2.dev public access (R2 → `blog` → Settings → Public access), so the Worker is the only public path and `private/` is actually private.

A later step can narrow the public surface further, for example serving only web and preview renditions of images referenced by published content and moving originals behind the API. The `upload_file_refs` table already records which pages and articles use each upload.

## Backfill

`backend/src/bin/backfill_media.rs` (`backfill-media`) is a one-off tool. It is not part of the API, the Fly release command, or CI. Run it by hand from a workstation with production credentials, after the migration `20261215120000_upload_variants` has been applied and the Worker is serving `/media/*`. Every pass is a dry run unless `--apply`, and every pass is safe to repeat.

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
