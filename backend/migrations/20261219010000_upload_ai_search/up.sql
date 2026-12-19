-- AI visual indexing and semantic search for uploaded images and files.
-- Vision captioning/tagging produces `ai_caption`, `ai_description`, and `ai_tags`,
-- which are embedded with `text-embedding-3-small` into `ai_embedding` (1536 dims)
-- for pgvector cosine similarity search alongside keyword/metadata filters.
ALTER TABLE upload_files
    ADD COLUMN ai_caption TEXT,
    ADD COLUMN ai_description TEXT,
    ADD COLUMN ai_tags TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN ai_indexed_at TIMESTAMPTZ,
    ADD COLUMN ai_embedding vector(1536);

CREATE INDEX idx_upload_files_ai_tags ON upload_files USING GIN (ai_tags);
CREATE INDEX idx_upload_files_ai_indexed_at ON upload_files(ai_indexed_at);
