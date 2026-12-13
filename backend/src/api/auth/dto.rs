use std::collections::BTreeMap;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::core::auth::{
    AccountUpdate, IssuedMcpAccessToken, LoginInput, LoginResult, McpAccessToken, PasswordUpdate,
    RegistrationInput, UserData,
};

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct WorkosAuthorizeQuery {
    /// `authkit` (default), `Google`, `GitHub`, `Microsoft`, or `Apple`.
    pub provider: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct WorkosAuthorizeResponse {
    pub authorization_url: String,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct WorkosCallbackRequest {
    #[schema(min_length = 1, max_length = 512)]
    pub code: String,
    #[schema(min_length = 1, max_length = 180)]
    pub state: String,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct LoginRequest {
    #[schema(format = Email)]
    pub email: String,
    #[schema(min_length = 6)]
    pub password: String,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct RegisterRequest {
    #[schema(min_length = 2, max_length = 100)]
    pub name: String,
    #[schema(format = Email)]
    pub email: String,
    /// Password UTF-8 encoding must not exceed 72 bytes.
    #[schema(min_length = 8, max_length = 72)]
    pub password: String,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct LoginResponse {
    pub token: String,
    pub user: UserResponse,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UserResponse {
    pub id: String,
    pub name: String,
    pub email: String,
    pub role: String,
}

/// The signed-in account and how it signs in.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct AccountResponse {
    pub id: String,
    pub name: String,
    pub email: String,
    pub role: String,
    /// True when the account is linked to a WorkOS user. Its email then
    /// changes in WorkOS and syncs on the next sign-in.
    pub workos_linked: bool,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UpdateAccountRequest {
    #[schema(min_length = 2, max_length = 100)]
    pub name: String,
    #[schema(format = Email)]
    pub email: String,
    /// Required to change the sign-in email of an account that signs in with
    /// a password. Not used for a name-only change.
    /// Password UTF-8 encoding must not exceed 72 bytes.
    #[serde(default)]
    #[schema(max_length = 72)]
    pub current_password: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePasswordRequest {
    /// Password UTF-8 encoding must not exceed 72 bytes.
    #[schema(min_length = 6, max_length = 72)]
    pub current_password: String,
    /// Password UTF-8 encoding must not exceed 72 bytes.
    #[schema(min_length = 6, max_length = 72)]
    pub new_password: String,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct DeleteAccountRequest {
    /// Password UTF-8 encoding must not exceed 72 bytes.
    #[schema(min_length = 1, max_length = 72)]
    pub password: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct MessageResponse {
    pub message: &'static str,
}

/// A password change signs out every earlier session, including the one that
/// made the request; `token` replaces it.
#[derive(Debug, Serialize, ToSchema)]
pub struct PasswordUpdateResponse {
    pub message: &'static str,
    pub token: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AuthErrorResponse {
    pub error: String,
    pub code: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<BTreeMap<String, String>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidationIssue {
    pub field: &'static str,
    pub message: String,
}

pub trait Validate {
    fn validate(&self) -> Vec<ValidationIssue>;
}

impl Validate for WorkosCallbackRequest {
    fn validate(&self) -> Vec<ValidationIssue> {
        let mut issues = Vec::new();
        validate_length(&mut issues, "Code", &self.code, 1, Some(512));
        validate_length(&mut issues, "State", &self.state, 1, Some(180));
        if self.code.chars().any(char::is_control) {
            issues.push(ValidationIssue {
                field: "Code",
                message: "Code must not contain control characters".to_owned(),
            });
        }
        issues
    }
}

impl Validate for LoginRequest {
    fn validate(&self) -> Vec<ValidationIssue> {
        let mut issues = Vec::new();
        validate_email(&mut issues, "Email", &self.email);
        validate_length(&mut issues, "Password", &self.password, 6, None);
        issues
    }
}

impl Validate for RegisterRequest {
    fn validate(&self) -> Vec<ValidationIssue> {
        let mut issues = Vec::new();
        validate_length(&mut issues, "Name", &self.name, 2, Some(100));
        validate_email(&mut issues, "Email", &self.email);
        validate_length(&mut issues, "Password", &self.password, 8, None);
        validate_password_bytes(&mut issues, "Password", &self.password);
        issues
    }
}

impl Validate for UpdateAccountRequest {
    fn validate(&self) -> Vec<ValidationIssue> {
        let mut issues = Vec::new();
        validate_length(&mut issues, "Name", &self.name, 2, Some(100));
        validate_email(&mut issues, "Email", &self.email);
        if let Some(password) = &self.current_password {
            validate_password_bytes(&mut issues, "CurrentPassword", password);
        }
        issues
    }
}

impl Validate for UpdatePasswordRequest {
    fn validate(&self) -> Vec<ValidationIssue> {
        let mut issues = Vec::new();
        validate_length(
            &mut issues,
            "CurrentPassword",
            &self.current_password,
            6,
            None,
        );
        validate_password_bytes(&mut issues, "CurrentPassword", &self.current_password);
        validate_length(&mut issues, "NewPassword", &self.new_password, 6, None);
        validate_password_bytes(&mut issues, "NewPassword", &self.new_password);
        issues
    }
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CreateMcpTokenRequest {
    #[schema(min_length = 1, max_length = 100)]
    pub name: String,
}

/// MCP access token metadata. The plaintext and the hash are not included.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct McpTokenResponse {
    pub id: Uuid,
    pub name: String,
    pub token_prefix: String,
    pub created_at: DateTime<Utc>,
    pub last_used_at: Option<DateTime<Utc>>,
    pub revoked_at: Option<DateTime<Utc>>,
    /// OAuth client name. Null for a token created at `POST /auth/mcp-tokens`.
    pub client_name: Option<String>,
    pub expires_at: Option<DateTime<Utc>>,
}

/// Create response. `token` is the bearer secret and is not returned again.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct McpTokenCreatedResponse {
    pub id: Uuid,
    pub name: String,
    pub token: String,
    pub token_prefix: String,
    pub created_at: DateTime<Utc>,
    pub last_used_at: Option<DateTime<Utc>>,
    pub revoked_at: Option<DateTime<Utc>>,
    pub client_name: Option<String>,
    pub expires_at: Option<DateTime<Utc>>,
}

impl From<McpAccessToken> for McpTokenResponse {
    fn from(token: McpAccessToken) -> Self {
        Self {
            id: token.id,
            name: token.name,
            token_prefix: token.token_prefix,
            created_at: token.created_at,
            last_used_at: token.last_used_at,
            revoked_at: token.revoked_at,
            client_name: token.client_name,
            expires_at: token.expires_at,
        }
    }
}

impl From<IssuedMcpAccessToken> for McpTokenCreatedResponse {
    fn from(issued: IssuedMcpAccessToken) -> Self {
        Self {
            id: issued.record.id,
            name: issued.record.name,
            token: issued.plaintext,
            token_prefix: issued.record.token_prefix,
            created_at: issued.record.created_at,
            last_used_at: issued.record.last_used_at,
            revoked_at: issued.record.revoked_at,
            client_name: issued.record.client_name,
            expires_at: issued.record.expires_at,
        }
    }
}

impl Validate for CreateMcpTokenRequest {
    fn validate(&self) -> Vec<ValidationIssue> {
        let mut issues = Vec::new();
        validate_length(&mut issues, "Name", self.name.trim(), 1, Some(100));
        issues
    }
}

impl Validate for DeleteAccountRequest {
    fn validate(&self) -> Vec<ValidationIssue> {
        let mut issues = Vec::new();
        if self.password.is_empty() {
            issues.push(ValidationIssue {
                field: "Password",
                message: "Password is required".to_owned(),
            });
        } else {
            validate_password_bytes(&mut issues, "Password", &self.password);
        }
        issues
    }
}

fn validate_password_bytes(issues: &mut Vec<ValidationIssue>, field: &'static str, value: &str) {
    if value.len() > 72 {
        issues.push(ValidationIssue {
            field,
            message: format!("{field} must be at most 72 bytes when UTF-8 encoded"),
        });
    }
}

impl From<LoginRequest> for LoginInput {
    fn from(request: LoginRequest) -> Self {
        Self {
            email: request.email,
            password: request.password,
        }
    }
}

impl From<RegisterRequest> for RegistrationInput {
    fn from(request: RegisterRequest) -> Self {
        Self {
            name: request.name,
            email: request.email,
            password: request.password,
        }
    }
}

impl From<UpdateAccountRequest> for AccountUpdate {
    fn from(request: UpdateAccountRequest) -> Self {
        Self {
            name: request.name,
            email: request.email.trim().to_owned(),
            current_password: request
                .current_password
                .filter(|password| !password.is_empty()),
        }
    }
}

impl From<UpdatePasswordRequest> for PasswordUpdate {
    fn from(request: UpdatePasswordRequest) -> Self {
        Self {
            current_password: request.current_password,
            new_password: request.new_password,
        }
    }
}

impl From<LoginResult> for LoginResponse {
    fn from(result: LoginResult) -> Self {
        Self {
            token: result.token,
            user: UserResponse::from(result.user),
        }
    }
}

impl From<UserData> for UserResponse {
    fn from(user: UserData) -> Self {
        Self {
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
        }
    }
}

fn validate_email(issues: &mut Vec<ValidationIssue>, field: &'static str, value: &str) {
    if value.is_empty() {
        issues.push(ValidationIssue {
            field,
            message: format!("{field} is required"),
        });
    } else if !email_address::EmailAddress::is_valid(value) {
        issues.push(ValidationIssue {
            field,
            message: format!("{field} must be a valid email address"),
        });
    }
}

fn validate_length(
    issues: &mut Vec<ValidationIssue>,
    field: &'static str,
    value: &str,
    minimum: usize,
    maximum: Option<usize>,
) {
    if value.is_empty() {
        issues.push(ValidationIssue {
            field,
            message: format!("{field} is required"),
        });
    } else if value.chars().count() < minimum {
        issues.push(ValidationIssue {
            field,
            message: format!("{field} must be at least {minimum} characters"),
        });
    } else if let Some(maximum) = maximum
        && value.chars().count() > maximum
    {
        issues.push(ValidationIssue {
            field,
            message: format!("{field} must be at most {maximum} characters"),
        });
    }
}
