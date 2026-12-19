-- Visual enrichment, semantic search, edit locks, and archiving for uploaded files.
-- Vision enrichment runs asynchronously on upload and populates `alt_text` (alt text),
-- `description`, `tags`, and `embedding` (1536-dim pgvector).
-- User edits set `*_edited` flags so later re-enrichment never overwrites human edits.
-- `archived_at` hides clutter from default views without breaking references or deleting objects.
ALTER TABLE upload_files
    ADD COLUMN alt_text TEXT,
    ADD COLUMN description TEXT,
    ADD COLUMN tags TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN indexed_at TIMESTAMPTZ,
    ADD COLUMN embedding vector(1536),
    ADD COLUMN alt_text_edited BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN description_edited BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN tags_edited BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN enrichment_attempts INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN enrichment_failed_at TIMESTAMPTZ,
    ADD COLUMN archived_at TIMESTAMPTZ;

CREATE INDEX idx_upload_files_tags ON upload_files USING GIN (tags);
CREATE INDEX idx_upload_files_indexed_at ON upload_files(indexed_at);
CREATE INDEX idx_upload_files_archived_at ON upload_files(archived_at);
