-- A browser that has ever carried a signed-in session belongs to the author or
-- another account holder. Its visits stay recorded but leave every count.
ALTER TABLE visitor
    ADD COLUMN staff BOOLEAN NOT NULL DEFAULT false;

CREATE VIEW counted_visitor AS
SELECT *
FROM visitor
WHERE NOT staff;

CREATE VIEW counted_event AS
SELECT e.*
FROM reader_event e
WHERE NOT EXISTS (
    SELECT 1 FROM visitor v WHERE v.id = e.visitor_id AND v.staff
);
