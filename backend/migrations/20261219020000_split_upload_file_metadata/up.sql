-- Split visual metadata, enrichment state, and pgvector embeddings out of
-- `upload_files` into a 1:1 `upload_file_metadata` table.
-- Keeps `upload_files` at 25 columns (<= Diesel's 32-column default so we can
-- drop `64-column-tables` and keep Rust compile times fast) and avoids loading
-- 1536-dim vectors on ordinary file lookups.
CREATE TABLE upload_file_metadata (
    upload_file_id UUID PRIMARY KEY REFERENCES upload_files(id) ON DELETE CASCADE,
    alt_text TEXT,
    description TEXT,
    tags TEXT[] NOT NULL DEFAULT '{}',
    indexed_at TIMESTAMPTZ,
    embedding vector(1536),
    alt_text_edited BOOLEAN NOT NULL DEFAULT FALSE,
    description_edited BOOLEAN NOT NULL DEFAULT FALSE,
    tags_edited BOOLEAN NOT NULL DEFAULT FALSE,
    enrichment_attempts INTEGER NOT NULL DEFAULT 0,
    enrichment_failed_at TIMESTAMPTZ
);

INSERT INTO upload_file_metadata (
    upload_file_id,
    alt_text,
    description,
    tags,
    indexed_at,
    embedding,
    alt_text_edited,
    description_edited,
    tags_edited,
    enrichment_attempts,
    enrichment_failed_at
)
SELECT
    id,
    alt_text,
    description,
    tags,
    indexed_at,
    embedding,
    alt_text_edited,
    description_edited,
    tags_edited,
    enrichment_attempts,
    enrichment_failed_at
FROM upload_files
WHERE alt_text IS NOT NULL
   OR description IS NOT NULL
   OR cardinality(tags) > 0
   OR indexed_at IS NOT NULL
   OR embedding IS NOT NULL
   OR alt_text_edited
   OR description_edited
   OR tags_edited
   OR enrichment_attempts > 0
   OR enrichment_failed_at IS NOT NULL;

CREATE INDEX idx_upload_file_metadata_tags ON upload_file_metadata USING GIN (tags);
CREATE INDEX idx_upload_file_metadata_indexed_at ON upload_file_metadata(indexed_at);

DROP INDEX IF EXISTS idx_upload_files_tags;
DROP INDEX IF EXISTS idx_upload_files_indexed_at;

ALTER TABLE upload_files
    DROP COLUMN IF EXISTS enrichment_failed_at,
    DROP COLUMN IF EXISTS enrichment_attempts,
    DROP COLUMN IF EXISTS tags_edited,
    DROP COLUMN IF EXISTS description_edited,
    DROP COLUMN IF EXISTS alt_text_edited,
    DROP COLUMN IF EXISTS embedding,
    DROP COLUMN IF EXISTS indexed_at,
    DROP COLUMN IF EXISTS tags,
    DROP COLUMN IF EXISTS description,
    DROP COLUMN IF EXISTS alt_text;
