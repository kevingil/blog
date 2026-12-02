CREATE TABLE visitor (
    id UUID PRIMARY KEY,
    first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_path TEXT
);

CREATE TABLE article_view_day (
    article_id UUID NOT NULL REFERENCES article(id) ON DELETE CASCADE,
    day DATE NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('first_party', 'google_analytics')),
    views INTEGER NOT NULL DEFAULT 0 CHECK (views >= 0),
    PRIMARY KEY (article_id, day, source)
);

CREATE INDEX article_view_day_day_idx ON article_view_day (day);

INSERT INTO page (slug, title, content, description, is_published, meta_data)
SELECT 'about', 'About', '', 'About this site', true,
       '{"system":"about","show_social_links":true}'::jsonb
WHERE NOT EXISTS (SELECT 1 FROM page WHERE slug = 'about');

UPDATE page
SET meta_data = COALESCE(meta_data, '{}'::jsonb) || '{"system":"about"}'::jsonb
WHERE slug = 'about'
  AND COALESCE(meta_data->>'system', '') = '';
