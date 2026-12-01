-- Article sources are shared objects. The normalized URL is the identity.
-- Insights keep using data_source; this migration only touches article_source.

ALTER TABLE article_source ADD COLUMN url_key TEXT;

UPDATE article_source
SET url_key = lower(
    regexp_replace(
        regexp_replace(btrim(url), '#.*$', ''),
        '/+$',
        ''
    )
)
WHERE url IS NOT NULL AND btrim(url) <> '';

CREATE TABLE article_source_link (
    article_id UUID NOT NULL REFERENCES article(id) ON DELETE CASCADE,
    source_id UUID NOT NULL REFERENCES article_source(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (article_id, source_id)
);

CREATE INDEX article_source_link_source_id ON article_source_link (source_id);

INSERT INTO article_source_link (article_id, source_id, created_at)
SELECT article_id, id, COALESCE(created_at, NOW())
FROM article_source;

WITH ranked AS (
    SELECT
        id,
        FIRST_VALUE(id) OVER (
            PARTITION BY url_key
            ORDER BY created_at NULLS LAST, id
        ) AS keep_id
    FROM article_source
    WHERE url_key IS NOT NULL
)
DELETE FROM article_source_link AS link
USING ranked
WHERE link.source_id = ranked.id
  AND ranked.id <> ranked.keep_id
  AND EXISTS (
      SELECT 1
      FROM article_source_link AS existing
      WHERE existing.article_id = link.article_id
        AND existing.source_id = ranked.keep_id
  );

WITH ranked AS (
    SELECT
        id,
        FIRST_VALUE(id) OVER (
            PARTITION BY url_key
            ORDER BY created_at NULLS LAST, id
        ) AS keep_id
    FROM article_source
    WHERE url_key IS NOT NULL
)
UPDATE article_source_link AS link
SET source_id = ranked.keep_id
FROM ranked
WHERE link.source_id = ranked.id
  AND ranked.id <> ranked.keep_id;

DELETE FROM article_source
WHERE url_key IS NOT NULL
  AND NOT EXISTS (
      SELECT 1 FROM article_source_link WHERE source_id = article_source.id
  );

CREATE UNIQUE INDEX article_source_url_key_key
    ON article_source (url_key)
    WHERE url_key IS NOT NULL;

ALTER TABLE article_source DROP COLUMN article_id;
