DROP INDEX IF EXISTS idx_upload_files_archived_at;
DROP INDEX IF EXISTS idx_upload_files_indexed_at;
DROP INDEX IF EXISTS idx_upload_files_tags;

ALTER TABLE upload_files
    DROP COLUMN IF EXISTS archived_at,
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
