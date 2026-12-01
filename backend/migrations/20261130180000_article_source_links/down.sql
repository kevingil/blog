ALTER TABLE article_source
    ADD COLUMN article_id UUID REFERENCES article(id) ON DELETE CASCADE;

UPDATE article_source AS source
SET article_id = (
    SELECT link.article_id
    FROM article_source_link AS link
    WHERE link.source_id = source.id
    ORDER BY link.created_at
    LIMIT 1
);

DELETE FROM article_source WHERE article_id IS NULL;

ALTER TABLE article_source ALTER COLUMN article_id SET NOT NULL;

DROP INDEX IF EXISTS article_source_url_key_key;
ALTER TABLE article_source DROP COLUMN url_key;
DROP TABLE article_source_link;
