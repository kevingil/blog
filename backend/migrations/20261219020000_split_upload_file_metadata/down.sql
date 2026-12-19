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
    ADD COLUMN enrichment_failed_at TIMESTAMPTZ;

UPDATE upload_files f
SET alt_text = m.alt_text,
    description = m.description,
    tags = m.tags,
    indexed_at = m.indexed_at,
    embedding = m.embedding,
    alt_text_edited = m.alt_text_edited,
    description_edited = m.description_edited,
    tags_edited = m.tags_edited,
    enrichment_attempts = m.enrichment_attempts,
    enrichment_failed_at = m.enrichment_failed_at
FROM upload_file_metadata m
WHERE m.upload_file_id = f.id;

CREATE INDEX idx_upload_files_tags ON upload_files USING GIN (tags);
CREATE INDEX idx_upload_files_indexed_at ON upload_files(indexed_at);

DROP TABLE IF EXISTS upload_file_metadata;
