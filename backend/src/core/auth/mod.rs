mod service;
mod types;

pub mod oauth;
pub mod workos;

pub use service::{AccountRepository, AuthService, Claims, mcp_token_hash};
pub use types::{
    Account, AccountId, AccountUpdate, AuthorizationCode, IssuedMcpAccessToken, LoginInput,
    LoginResult, McpAccessToken, NewAuthorizationCode, NewMcpAccessToken, NewOauthClient,
    OauthClient, OauthTokenRotation, PasswordUpdate, RegistrationInput, UserData,
};
pub use workos::{WorkosAuthenticator, WorkosIdentity};
