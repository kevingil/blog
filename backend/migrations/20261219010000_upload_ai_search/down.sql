DROP INDEX IF EXISTS idx_upload_files_ai_indexed_at;
DROP INDEX IF EXISTS idx_upload_files_ai_tags;

ALTER TABLE upload_files
    DROP COLUMN IF EXISTS ai_embedding,
    DROP COLUMN IF EXISTS ai_indexed_at,
    DROP COLUMN IF EXISTS ai_tags,
    DROP COLUMN IF EXISTS ai_description,
    DROP COLUMN IF EXISTS ai_caption;
