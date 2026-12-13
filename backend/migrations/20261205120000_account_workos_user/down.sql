DROP INDEX IF EXISTS account_workos_user_id_unique;

ALTER TABLE account
    DROP COLUMN IF EXISTS workos_user_id;
