DROP VIEW IF EXISTS counted_event;
DROP VIEW IF EXISTS counted_visitor;
ALTER TABLE visitor DROP COLUMN IF EXISTS staff;
