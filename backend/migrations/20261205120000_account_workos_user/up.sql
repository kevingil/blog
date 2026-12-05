-- Links an account to the WorkOS user that signed in with AuthKit.
-- NULL until that account completes a verified WorkOS login.
ALTER TABLE account
    ADD COLUMN workos_user_id VARCHAR(255);

CREATE UNIQUE INDEX account_workos_user_id_unique
    ON account (workos_user_id);
