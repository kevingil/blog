use std::{sync::Arc, time::Duration};

use async_trait::async_trait;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use bcrypt::{non_truncating_hash, non_truncating_verify};
use chrono::Utc;
use jsonwebtoken::{
    Algorithm, DecodingKey, EncodingKey, Header, TokenData, Validation, decode, encode,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::Semaphore;
use uuid::Uuid;

use crate::{
    error::AppError,
    setup::{SUPERUSER_ROLE, registration_role},
};

use super::{
    Account, AccountId, AccountUpdate, AuthorizationCode, IssuedMcpAccessToken, LoginInput,
    LoginResult, McpAccessToken, NewAuthorizationCode, NewMcpAccessToken, NewOauthClient,
    OauthClient, OauthTokenRotation, RegistrationInput, UserData, workos::WorkosIdentity,
};

/// Distinguishes an MCP access token from a JWT, which always contains `.`.
pub(in crate::core::auth) const MCP_ACCESS_TOKEN_PREFIX: &str = "mcp_";
/// Characters of the plaintext shown in lists. Includes `mcp_` plus 8 hex chars.
pub(in crate::core::auth) const MCP_ACCESS_TOKEN_PREFIX_CHARS: usize = 12;
const MCP_ACCESS_TOKEN_RANDOM_HEX: usize = 64;
const MCP_ACCESS_TOKEN_LEN: usize = MCP_ACCESS_TOKEN_PREFIX.len() + MCP_ACCESS_TOKEN_RANDOM_HEX;
/// How long `last_used_at` may sit before authentication writes it again.
const MCP_TOKEN_LAST_USED_REFRESH_SECONDS: i64 = 60;

const BCRYPT_COST: u32 = 10;
const BCRYPT_MAX_PASSWORD_BYTES: usize = 72;
const BCRYPT_PARALLELISM: usize = 4;
const TOKEN_LIFETIME: Duration = Duration::from_secs(30 * 24 * 60 * 60);
/// How recent a sign-in must be to delete the account.
const RECENT_SIGN_IN_SECONDS: i64 = 10 * 60;
/// Prefix of the value stored in `password_hash` once an account signs in
/// only through WorkOS. It is not a bcrypt hash, so no password matches it.
/// The random suffix still changes the session version when it is written.
const WORKOS_ONLY_PREFIX: &str = "!workos:";
/// Verified when no account matches the email, so a miss costs the same bcrypt
/// work as a wrong password and timing does not reveal which emails exist.
const UNKNOWN_ACCOUNT_HASH: &str = "$2b$10$jtQO49smyDNuKhbtFroZ5.x/dqeeUoR4iqDX4MEKn8azE7cs5LWrm";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Claims {
    pub sub: String,
    pub exp: usize,
    pub iat: usize,
    /// Digest of the credential stamp (`password_hash`) the token was issued
    /// against. Rewriting the stamp signs out every earlier session.
    pub sv: String,
    /// When the person last signed in (Unix seconds). A refreshed token keeps
    /// the original value, so refreshing does not count as a fresh sign-in.
    /// Tokens issued before this claim existed have none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auth_time: Option<usize>,
}

#[async_trait]
pub trait AccountRepository: Send + Sync {
    async fn find_by_id(&self, id: AccountId) -> Result<Option<Account>, AppError>;
    async fn find_by_email(&self, email: &str) -> Result<Option<Account>, AppError>;
    async fn create(&self, account: &Account) -> Result<(), AppError>;
    async fn update_identity(
        &self,
        id: AccountId,
        name: &str,
        email: &str,
    ) -> Result<bool, AppError>;
    async fn update_password_if_current(
        &self,
        id: AccountId,
        expected_password_hash: &str,
        new_password_hash: &str,
    ) -> Result<bool, AppError>;
    async fn delete_if_password_hash(
        &self,
        id: AccountId,
        expected_password_hash: &str,
    ) -> Result<bool, AppError>;

    async fn count(&self) -> Result<i64, AppError> {
        Ok(0)
    }

    /// Point site settings at this account when no public author is configured.
    async fn assign_public_author(&self, _id: AccountId) -> Result<(), AppError> {
        Ok(())
    }

    async fn insert_mcp_token(&self, _token: &NewMcpAccessToken) -> Result<(), AppError> {
        Err(AppError::internal("mcp access tokens are not available"))
    }

    async fn list_mcp_tokens(&self, _owner: AccountId) -> Result<Vec<McpAccessToken>, AppError> {
        Ok(Vec::new())
    }

    async fn find_active_mcp_token_by_hash(
        &self,
        _token_hash: &str,
    ) -> Result<Option<McpAccessToken>, AppError> {
        Ok(None)
    }

    async fn touch_mcp_token_last_used(&self, _id: Uuid) -> Result<(), AppError> {
        Ok(())
    }

    /// Revokes the owner's token. Returns the row when it belongs to `owner`,
    /// including when it was already revoked.
    async fn revoke_mcp_token(
        &self,
        _owner: AccountId,
        _id: Uuid,
    ) -> Result<Option<McpAccessToken>, AppError> {
        Ok(None)
    }

    async fn insert_oauth_client(&self, _client: &NewOauthClient) -> Result<(), AppError> {
        Err(AppError::internal("oauth clients are not available"))
    }

    async fn find_oauth_client(&self, _client_id: &str) -> Result<Option<OauthClient>, AppError> {
        Ok(None)
    }

    async fn insert_authorization_code(
        &self,
        _code: &NewAuthorizationCode,
    ) -> Result<(), AppError> {
        Err(AppError::internal(
            "oauth authorization codes are not available",
        ))
    }

    async fn consume_authorization_code(
        &self,
        _code_hash: &str,
    ) -> Result<Option<AuthorizationCode>, AppError> {
        Ok(None)
    }

    async fn rotate_oauth_refresh_token(
        &self,
        _refresh_hash: &str,
        _client_id: &str,
        _rotation: &OauthTokenRotation,
    ) -> Result<Option<McpAccessToken>, AppError> {
        Ok(None)
    }

    async fn find_by_workos_user_id(
        &self,
        _workos_user_id: &str,
    ) -> Result<Option<Account>, AppError> {
        Ok(None)
    }

    /// Case-insensitive email lookup used when linking a WorkOS login.
    /// Password login keeps the exact `find_by_email` match.
    async fn find_by_email_ci(&self, email: &str) -> Result<Option<Account>, AppError> {
        self.find_by_email(email).await
    }

    /// The WorkOS user id linked to the account, if any.
    async fn workos_user_id(&self, _id: AccountId) -> Result<Option<String>, AppError> {
        Ok(None)
    }

    /// Stores the WorkOS user id when the account has none, or the same id.
    /// Returns false when the account is missing or already linked to a
    /// different WorkOS user. A duplicate id is a conflict.
    async fn link_workos_user(
        &self,
        _id: AccountId,
        _workos_user_id: &str,
    ) -> Result<bool, AppError> {
        Err(AppError::internal("workos account links are not available"))
    }
}

#[derive(Clone)]
pub struct AuthService {
    pub(in crate::core::auth) accounts: Arc<dyn AccountRepository>,
    jwt_secret: Arc<[u8]>,
    bcrypt_slots: Arc<Semaphore>,
}

impl AuthService {
    pub fn new(
        accounts: Arc<dyn AccountRepository>,
        jwt_secret: impl AsRef<[u8]>,
    ) -> Result<Self, AppError> {
        if jwt_secret.as_ref().is_empty() {
            return Err(AppError::InvalidInput(
                "JWT secret must not be empty".to_owned(),
            ));
        }

        Ok(Self {
            accounts,
            jwt_secret: Arc::from(jwt_secret.as_ref()),
            bcrypt_slots: Arc::new(Semaphore::new(BCRYPT_PARALLELISM)),
        })
    }

    pub async fn hash_password(&self, password: &str) -> Result<String, AppError> {
        if password.len() > BCRYPT_MAX_PASSWORD_BYTES {
            return Err(AppError::InvalidInput(format!(
                "Password must be at most {BCRYPT_MAX_PASSWORD_BYTES} bytes"
            )));
        }

        let password = password.to_owned();
        let permit = self
            .bcrypt_slots
            .clone()
            .acquire_owned()
            .await
            .map_err(AppError::internal)?;
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            // bcrypt's non-truncating API reserves one byte for a C-style terminator
            // and rejects an otherwise Go-compatible 72-byte password. The explicit
            // length check above prevents truncation; this branch preserves Go's
            // accepted 72-byte boundary.
            if password.len() == BCRYPT_MAX_PASSWORD_BYTES {
                bcrypt::hash(password, BCRYPT_COST)
            } else {
                non_truncating_hash(password, BCRYPT_COST)
            }
            .map_err(AppError::internal)
        })
        .await
        .map_err(AppError::internal)?
    }

    async fn verify_password(
        &self,
        plain_text_password: &str,
        hashed_password: &str,
    ) -> Result<bool, AppError> {
        if plain_text_password.len() > BCRYPT_MAX_PASSWORD_BYTES {
            return Ok(false);
        }

        let password = plain_text_password.to_owned();
        let password_hash = hashed_password.to_owned();
        let permit = self
            .bcrypt_slots
            .clone()
            .acquire_owned()
            .await
            .map_err(AppError::internal)?;
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            let verified = if password.len() == BCRYPT_MAX_PASSWORD_BYTES {
                bcrypt::verify(password, &password_hash)
            } else {
                non_truncating_verify(password, &password_hash)
            };
            match verified {
                Ok(matches) => Ok(matches),
                Err(_) => Ok(false),
            }
        })
        .await
        .map_err(AppError::internal)?
    }

    /// Checks the email and password. A missing account does the same bcrypt work
    /// as a wrong password.
    pub async fn authenticate_credentials(&self, input: LoginInput) -> Result<Account, AppError> {
        let account = self
            .accounts
            .find_by_email(&input.email)
            .await
            .map_err(|_| AppError::Unauthorized)?;
        let Some(account) = account else {
            self.verify_password(&input.password, UNKNOWN_ACCOUNT_HASH)
                .await?;
            return Err(AppError::Unauthorized);
        };

        if is_workos_only(&account.password_hash) {
            self.verify_password(&input.password, UNKNOWN_ACCOUNT_HASH)
                .await?;
            return Err(AppError::Unauthorized);
        }
        if !self
            .verify_password(&input.password, &account.password_hash)
            .await?
        {
            return Err(AppError::Unauthorized);
        }
        // An account linked before its password was cleared still signs in
        // only through WorkOS. Checked after bcrypt so timing stays the same.
        if self.accounts.workos_user_id(account.id).await?.is_some() {
            return Err(AppError::Unauthorized);
        }
        Ok(account)
    }

    pub async fn login(&self, input: LoginInput) -> Result<LoginResult, AppError> {
        let account = self.authenticate_credentials(input).await?;
        self.issue_session(account)
    }

    /// Signs in the WorkOS user. An existing account is linked only when
    /// `email_verified` is true. An unverified email is rejected whether or
    /// not an account already uses it, so a provider that has not proved
    /// ownership cannot take over or reserve that address. A WorkOS user id
    /// that is already stored signs in without looking at the email again.
    pub async fn login_with_workos(
        &self,
        identity: WorkosIdentity,
    ) -> Result<LoginResult, AppError> {
        let user_id = identity.user_id.trim();
        if !valid_workos_user_id(user_id) {
            return Err(AppError::InvalidInput(
                "WorkOS user id is invalid".to_owned(),
            ));
        }
        let email = identity.email.trim();
        if email.len() > 255 || !email_address::EmailAddress::is_valid(email) {
            return Err(AppError::InvalidInput("WorkOS email is invalid".to_owned()));
        }

        if let Some(account) = self.accounts.find_by_workos_user_id(user_id).await? {
            let account = self.sync_workos_email(account, &identity, email).await;
            let account = self.clear_password(account).await?;
            return self.issue_session(account);
        }

        if let Some(account) = self.accounts.find_by_email_ci(email).await? {
            if !identity.email_verified {
                return Err(unverified_email());
            }
            if !self.accounts.link_workos_user(account.id, user_id).await? {
                return Err(AppError::Conflict(
                    "account is linked to another WorkOS user".to_owned(),
                ));
            }
            let account = self.clear_password(account).await?;
            return self.issue_session(account);
        }

        if !identity.email_verified {
            return Err(unverified_email());
        }

        let existing_accounts = self.accounts.count().await?;
        let account = Account {
            id: AccountId(Uuid::new_v4()),
            name: workos_display_name(&identity, email),
            email: email.to_lowercase(),
            password_hash: workos_only_stamp(),
            role: registration_role(existing_accounts).to_owned(),
            created_at: None,
            updated_at: None,
            bio: None,
            profile_image: None,
            email_public: None,
            social_links: None,
            meta_description: None,
            organization_id: None,
        };
        self.accounts.create(&account).await?;
        if !self.accounts.link_workos_user(account.id, user_id).await? {
            return Err(AppError::Conflict(
                "account is linked to another WorkOS user".to_owned(),
            ));
        }
        if existing_accounts == 0 {
            self.accounts.assign_public_author(account.id).await?;
        }
        self.issue_session(account)
    }

    /// Adds an account that signs in only through WorkOS. It links on the
    /// first WorkOS sign-in whose verified email matches. Anyone may do this
    /// while the database has no accounts; that first account becomes the
    /// admin. After that only an admin can add accounts.
    pub async fn register(
        &self,
        input: RegistrationInput,
        requested_by: Option<&Account>,
    ) -> Result<(), AppError> {
        let existing_accounts = self.accounts.count().await?;
        let requested_by_admin = requested_by.is_some_and(|account| account.role == SUPERUSER_ROLE);
        if existing_accounts > 0 && !requested_by_admin {
            return Err(AppError::Forbidden);
        }

        let email = input.email.trim().to_lowercase();
        if self.accounts.find_by_email_ci(&email).await?.is_some() {
            return Err(AppError::Conflict("resource already exists".to_owned()));
        }

        let account = Account {
            id: AccountId(Uuid::new_v4()),
            name: input.name,
            email,
            password_hash: workos_only_stamp(),
            role: registration_role(existing_accounts).to_owned(),
            created_at: None,
            updated_at: None,
            bio: None,
            profile_image: None,
            email_public: None,
            social_links: None,
            meta_description: None,
            organization_id: None,
        };
        self.accounts.create(&account).await?;
        if existing_accounts == 0 {
            self.accounts.assign_public_author(account.id).await?;
        }
        Ok(())
    }

    pub async fn get_account(&self, id: AccountId) -> Result<Account, AppError> {
        self.accounts
            .find_by_id(id)
            .await?
            .ok_or(AppError::NotFound)
    }

    /// Copies a verified WorkOS email onto an already linked account, so a
    /// sign-in email changed in WorkOS reaches the app. Skips the update when
    /// another account uses that email. A failed update does not fail sign-in.
    async fn sync_workos_email(
        &self,
        account: Account,
        identity: &WorkosIdentity,
        email: &str,
    ) -> Account {
        if !identity.email_verified || account.email.eq_ignore_ascii_case(email) {
            return account;
        }
        let email = email.to_lowercase();
        match self.accounts.find_by_email_ci(&email).await {
            Ok(Some(other)) if other.id != account.id => {
                tracing::warn!(
                    account_id = %account.id.0,
                    "workos email is used by another account; kept the stored email"
                );
                return account;
            }
            Ok(_) => {}
            Err(error) => {
                tracing::warn!(error = %error, "workos email sync lookup failed");
                return account;
            }
        }
        match self
            .accounts
            .update_identity(account.id, &account.name, &email)
            .await
        {
            Ok(true) => Account { email, ..account },
            Ok(false) => account,
            Err(error) => {
                tracing::warn!(error = %error, "workos email sync failed");
                account
            }
        }
    }

    /// Returns the account and whether it is linked to a WorkOS user.
    pub async fn get_account_with_link(&self, id: AccountId) -> Result<(Account, bool), AppError> {
        let account = self.get_account(id).await?;
        let linked = self.accounts.workos_user_id(id).await?.is_some();
        Ok((account, linked))
    }

    /// Updates the name and sign-in email. Changing the email needs the
    /// current password, so a stolen session cannot point the account at an
    /// address the thief controls and then link it to their WorkOS user. An
    /// account linked to WorkOS keeps the email WorkOS reports; it changes in
    /// WorkOS and syncs on the next sign-in.
    pub async fn update_account(
        &self,
        id: AccountId,
        update: AccountUpdate,
    ) -> Result<(), AppError> {
        let account = self.get_account(id).await?;
        let email = update.email.trim();

        if email != account.email {
            if self.accounts.workos_user_id(id).await?.is_some() {
                return Err(AppError::InvalidInput(
                    "This account signs in with WorkOS. Change the email there.".to_owned(),
                ));
            }
            let Some(current_password) = update.current_password.as_deref() else {
                return Err(AppError::InvalidInput(
                    "Current password is required to change the email".to_owned(),
                ));
            };
            if !self
                .verify_password(current_password, &account.password_hash)
                .await?
            {
                return Err(AppError::Unauthorized);
            }
            if let Some(existing) = self.accounts.find_by_email_ci(email).await?
                && existing.id != id
            {
                return Err(AppError::Conflict("resource already exists".to_owned()));
            }
        }

        if self
            .accounts
            .update_identity(id, &update.name, email)
            .await?
        {
            Ok(())
        } else {
            Err(AppError::NotFound)
        }
    }

    /// Replaces a stored password with a WorkOS-only stamp, so the database
    /// no longer holds a password for this account. The stamp changes the
    /// session version, which signs out sessions issued before the link.
    async fn clear_password(&self, account: Account) -> Result<Account, AppError> {
        if is_workos_only(&account.password_hash) {
            return Ok(account);
        }
        let stamp = workos_only_stamp();
        if self
            .accounts
            .update_password_if_current(account.id, &account.password_hash, &stamp)
            .await?
        {
            return Ok(Account {
                password_hash: stamp,
                ..account
            });
        }
        // Another request changed the stamp first. Use what is stored now.
        let current = self.get_account(account.id).await?;
        if is_workos_only(&current.password_hash) {
            Ok(current)
        } else {
            Err(AppError::Conflict(
                "account changed during sign-in; try again".to_owned(),
            ))
        }
    }

    /// Deletes the account. The caller must have signed in within the last
    /// ten minutes (`auth_time` from the session token) and type the
    /// account's email, so a stale or stolen session cannot delete it alone.
    pub async fn delete_account(
        &self,
        id: AccountId,
        confirm_email: &str,
        auth_time: Option<usize>,
    ) -> Result<(), AppError> {
        let account = self.get_account(id).await?;
        let signed_in_at = auth_time
            .and_then(|value| i64::try_from(value).ok())
            .unwrap_or(0);
        if Utc::now().timestamp().saturating_sub(signed_in_at) > RECENT_SIGN_IN_SECONDS {
            return Err(AppError::Forbidden);
        }
        if !confirm_email.trim().eq_ignore_ascii_case(&account.email) {
            return Err(AppError::InvalidInput(
                "Type your account email to confirm".to_owned(),
            ));
        }

        if self
            .accounts
            .delete_if_password_hash(id, &account.password_hash)
            .await?
        {
            Ok(())
        } else {
            Err(AppError::Unauthorized)
        }
    }

    /// A session for a sign-in that just happened.
    pub fn issue_session(&self, account: Account) -> Result<LoginResult, AppError> {
        let now = usize::try_from(Utc::now().timestamp()).map_err(AppError::internal)?;
        self.renew_session(account, Some(now))
    }

    /// A new token that keeps the sign-in time of the token it replaces.
    pub fn renew_session(
        &self,
        account: Account,
        auth_time: Option<usize>,
    ) -> Result<LoginResult, AppError> {
        Ok(LoginResult {
            token: self.issue_token_with_auth_time(&account, auth_time)?,
            user: UserData {
                id: account.id.0.to_string(),
                name: account.name,
                email: account.email,
                role: account.role,
            },
        })
    }

    pub fn issue_token(&self, account: &Account) -> Result<String, AppError> {
        let now = usize::try_from(Utc::now().timestamp()).map_err(AppError::internal)?;
        self.issue_token_with_auth_time(account, Some(now))
    }

    fn issue_token_with_auth_time(
        &self,
        account: &Account,
        auth_time: Option<usize>,
    ) -> Result<String, AppError> {
        let now = Utc::now().timestamp();
        let lifetime = i64::try_from(TOKEN_LIFETIME.as_secs()).map_err(AppError::internal)?;
        let expires_at = now
            .checked_add(lifetime)
            .ok_or(AppError::internal("token expiry overflowed"))?;
        let claims = Claims {
            sub: account.id.0.to_string(),
            exp: usize::try_from(expires_at).map_err(AppError::internal)?,
            iat: usize::try_from(now).map_err(AppError::internal)?,
            sv: session_version(&account.password_hash),
            auth_time,
        };

        encode(
            &Header::new(Algorithm::HS256),
            &claims,
            &EncodingKey::from_secret(&self.jwt_secret),
        )
        .map_err(AppError::internal)
    }

    pub fn validate_token(&self, token: &str) -> Result<TokenData<Claims>, AppError> {
        let mut validation = Validation::new(Algorithm::HS256);
        validation.leeway = 0;
        validation.set_required_spec_claims(&["exp"]);
        decode::<Claims>(
            token,
            &DecodingKey::from_secret(&self.jwt_secret),
            &validation,
        )
        .map_err(|_| AppError::Unauthorized)
    }

    /// Resolves a JWT to its account. Rejects tokens that are invalid or
    /// expired, whose account was deleted, or that predate a password change.
    /// MCP access tokens are not accepted here.
    pub async fn authenticate(&self, token: &str) -> Result<Account, AppError> {
        let claims = self.validate_token(token)?.claims;
        let id = Uuid::parse_str(&claims.sub)
            .map(AccountId)
            .map_err(|_| AppError::Unauthorized)?;
        let account = self
            .accounts
            .find_by_id(id)
            .await?
            .ok_or(AppError::Unauthorized)?;
        if claims.sv != session_version(&account.password_hash) {
            return Err(AppError::Unauthorized);
        }
        Ok(account)
    }

    /// Resolves either a JWT session or a live MCP access token. Password
    /// changes invalidate the JWT and leave the MCP token in place.
    pub async fn authenticate_bearer(&self, token: &str) -> Result<Account, AppError> {
        if token.starts_with(MCP_ACCESS_TOKEN_PREFIX) {
            return self.authenticate_mcp_token(token).await;
        }
        self.authenticate(token).await
    }

    pub async fn create_mcp_token(
        &self,
        owner: AccountId,
        name: &str,
    ) -> Result<IssuedMcpAccessToken, AppError> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 100 {
            return Err(AppError::InvalidInput(
                "token name must be 1 to 100 characters".to_owned(),
            ));
        }
        let plaintext = generate_mcp_access_token();
        let token_prefix = plaintext[..MCP_ACCESS_TOKEN_PREFIX_CHARS].to_owned();
        let created_at = Utc::now();
        let record = McpAccessToken {
            id: Uuid::new_v4(),
            account_id: owner,
            name: name.to_owned(),
            token_prefix: token_prefix.clone(),
            created_at,
            last_used_at: None,
            revoked_at: None,
            client_name: None,
            expires_at: None,
        };
        self.accounts
            .insert_mcp_token(&NewMcpAccessToken {
                id: record.id,
                account_id: owner,
                name: name.to_owned(),
                token_hash: mcp_token_hash(&plaintext),
                token_prefix,
                created_at,
                oauth_client_id: None,
                client_name: None,
                expires_at: None,
                refresh_token_hash: None,
                refresh_expires_at: None,
            })
            .await?;
        Ok(IssuedMcpAccessToken { record, plaintext })
    }

    pub async fn list_mcp_tokens(&self, owner: AccountId) -> Result<Vec<McpAccessToken>, AppError> {
        self.accounts.list_mcp_tokens(owner).await
    }

    pub async fn revoke_mcp_token(
        &self,
        owner: AccountId,
        id: Uuid,
    ) -> Result<McpAccessToken, AppError> {
        self.accounts
            .revoke_mcp_token(owner, id)
            .await?
            .ok_or(AppError::NotFound)
    }

    async fn authenticate_mcp_token(&self, token: &str) -> Result<Account, AppError> {
        if token.len() != MCP_ACCESS_TOKEN_LEN {
            return Err(AppError::Unauthorized);
        }
        let Some(record) = self
            .accounts
            .find_active_mcp_token_by_hash(&mcp_token_hash(token))
            .await?
        else {
            return Err(AppError::Unauthorized);
        };
        self.note_mcp_token_use(&record).await;
        self.accounts
            .find_by_id(record.account_id)
            .await?
            .ok_or(AppError::Unauthorized)
    }

    /// Writes `last_used_at` on first use and again once it is at least a
    /// minute old. A failed write does not fail the request.
    async fn note_mcp_token_use(&self, record: &McpAccessToken) {
        let stale = match record.last_used_at {
            None => true,
            Some(seen) => {
                Utc::now().signed_duration_since(seen)
                    >= chrono::Duration::seconds(MCP_TOKEN_LAST_USED_REFRESH_SECONDS)
            }
        };
        if !stale {
            return;
        }
        if let Err(error) = self.accounts.touch_mcp_token_last_used(record.id).await {
            tracing::warn!(
                error = %error,
                token_id = %record.id,
                "mcp access token last_used_at update failed"
            );
        }
    }
}

fn workos_only_stamp() -> String {
    format!("{WORKOS_ONLY_PREFIX}{}", Uuid::new_v4())
}

fn is_workos_only(password_hash: &str) -> bool {
    password_hash.starts_with(WORKOS_ONLY_PREFIX)
}

fn unverified_email() -> AppError {
    AppError::InvalidInput("Email is not verified".to_owned())
}

fn valid_workos_user_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 255
        && value.chars().all(|character| character.is_ascii_graphic())
}

fn workos_display_name(identity: &WorkosIdentity, email: &str) -> String {
    let combined = [
        identity.first_name.as_deref(),
        identity.last_name.as_deref(),
    ]
    .into_iter()
    .flatten()
    .map(str::trim)
    .filter(|part| !part.is_empty())
    .collect::<Vec<_>>()
    .join(" ");
    let source = if combined.is_empty() {
        email.split('@').next().unwrap_or("Reader")
    } else {
        combined.as_str()
    };
    let mut name = source.chars().take(100).collect::<String>();
    if name.chars().count() < 2 {
        name = "Reader".to_owned();
    }
    name
}

fn session_version(password_hash: &str) -> String {
    let digest = Sha256::digest(password_hash.as_bytes());
    URL_SAFE_NO_PAD.encode(&digest[..16])
}

/// Hex SHA-256 of the bearer plaintext. This is the only form stored.
pub fn mcp_token_hash(plaintext: &str) -> String {
    hex::encode(Sha256::digest(plaintext.as_bytes()))
}

/// `mcp_` plus 64 hex characters from two v4 UUIDs (256 bits, OS CSPRNG).
fn generate_mcp_access_token() -> String {
    random_bearer(MCP_ACCESS_TOKEN_PREFIX)
}

/// `prefix` plus 64 hex characters from two v4 UUIDs.
pub(in crate::core::auth) fn random_bearer(prefix: &str) -> String {
    let mut token = String::with_capacity(prefix.len() + MCP_ACCESS_TOKEN_RANDOM_HEX);
    token.push_str(prefix);
    token.push_str(&Uuid::new_v4().simple().to_string());
    token.push_str(&Uuid::new_v4().simple().to_string());
    token
}
