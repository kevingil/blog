ALTER TABLE reader_event
    DROP COLUMN IF EXISTS screen,
    DROP COLUMN IF EXISTS referrer;
