-- Every image upload keeps three renditions in object storage. Postgres is the
-- inventory: the original row already lives here, and these columns record the
-- web (blog/page) and preview (grid/thumbnail) renditions written beside it
-- under `.variants/web/<key>` and `.variants/preview/<key>`. NULL means the
-- rendition was not generated (not an image, already small enough, or not yet
-- backfilled); readers fall back to the original. All renditions share the
-- row's single blurhash.
ALTER TABLE upload_files
    ADD COLUMN web_key TEXT,
    ADD COLUMN web_content_type TEXT,
    ADD COLUMN web_byte_size BIGINT,
    ADD COLUMN web_width INTEGER,
    ADD COLUMN web_height INTEGER,
    ADD COLUMN preview_key TEXT,
    ADD COLUMN preview_content_type TEXT,
    ADD COLUMN preview_byte_size BIGINT,
    ADD COLUMN preview_width INTEGER,
    ADD COLUMN preview_height INTEGER,
    ADD COLUMN variants_generated_at TIMESTAMPTZ;
