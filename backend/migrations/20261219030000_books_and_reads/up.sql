-- Books / Reads library with optional Goodreads RSS sync and CMS-owned reviews & curation.
CREATE TABLE IF NOT EXISTS book (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    goodreads_book_id VARCHAR(64) UNIQUE,
    title VARCHAR(500) NOT NULL,
    author VARCHAR(255) NOT NULL DEFAULT '',
    isbn VARCHAR(64),
    cover_url TEXT NOT NULL DEFAULT '',
    goodreads_url TEXT NOT NULL DEFAULT '',
    shelf VARCHAR(50) NOT NULL DEFAULT 'read',
    rating SMALLINT,
    read_at TIMESTAMPTZ,
    goodreads_review TEXT NOT NULL DEFAULT '',
    review TEXT NOT NULL DEFAULT '',
    is_favorite BOOLEAN NOT NULL DEFAULT FALSE,
    is_bookmarked BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT book_rating_range CHECK (rating IS NULL OR (rating >= 1 AND rating <= 5))
);

CREATE INDEX IF NOT EXISTS idx_book_shelf_read_at ON book (shelf, read_at DESC NULLS LAST, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_book_bookmarked ON book (is_bookmarked, is_favorite, sort_order, created_at DESC);

CREATE TABLE IF NOT EXISTS reads_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    goodreads_profile_url TEXT NOT NULL DEFAULT '',
    goodreads_last_synced_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO reads_settings (id, goodreads_profile_url)
VALUES (1, '')
ON CONFLICT (id) DO NOTHING;
