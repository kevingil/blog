CREATE TABLE reader_event (
    id BIGSERIAL PRIMARY KEY,
    visitor_id UUID,
    seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    path TEXT NOT NULL,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    place TEXT,
    title TEXT
);

CREATE INDEX reader_event_seen_idx ON reader_event (seen_at DESC);

INSERT INTO reader_event (visitor_id, seen_at, path, latitude, longitude, place, title)
SELECT
    v.id,
    v.last_seen,
    COALESCE(v.last_path, '/'),
    v.latitude,
    v.longitude,
    v.place,
    (
        SELECT COALESCE(NULLIF(a.published_title, ''), NULLIF(a.draft_title, ''))
        FROM article a
        WHERE a.slug = split_part(ltrim(COALESCE(v.last_path, ''), '/'), '/', 2)
           OR a.id::text = split_part(ltrim(COALESCE(v.last_path, ''), '/'), '/', 2)
        LIMIT 1
    )
FROM visitor v;
