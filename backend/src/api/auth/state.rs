use std::sync::Arc;

use axum::{
    extract::{FromRef, FromRequestParts, Request, State},
    http::{
        HeaderMap, HeaderValue, StatusCode,
        header::{AUTHORIZATION, SEC_WEBSOCKET_PROTOCOL, WWW_AUTHENTICATE},
        request::Parts,
    },
    middleware::Next,
    response::Response,
};

use crate::{
    core::auth::{
        Account, AccountId, AuthService, WorkosAuthenticator, oauth::resource_metadata_header,
    },
    error::AppError,
};

use super::throttle::LoginThrottle;

/// Browsers cannot set headers on a WebSocket handshake, so socket clients
/// offer the subprotocols `bearer` and `<token>`. The server selects `bearer`.
pub const WEBSOCKET_BEARER_PROTOCOL: &str = "bearer";

#[derive(Clone)]
pub struct AuthState {
    service: Arc<AuthService>,
    login_throttle: Arc<LoginThrottle>,
    public_base_url: String,
    public_app_url: String,
    workos: Option<Arc<dyn WorkosAuthenticator>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AuthenticatedAccount(pub AccountId);

impl AuthenticatedAccount {
    pub const fn into_inner(self) -> AccountId {
        self.0
    }
}

impl<S> FromRequestParts<S> for AuthenticatedAccount
where
    S: Send + Sync,
    AuthState: FromRef<S>,
{
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let auth = AuthState::from_ref(state);
        let account = auth.authenticate(&parts.headers).await?;
        Ok(Self(account.id))
    }
}

/// The caller's account on endpoints that are public but show signed-in
/// authors more. A missing, expired, or revoked token reads as anonymous.
#[derive(Debug, Clone, PartialEq)]
pub struct OptionalAccount(pub Option<Account>);

impl<S> FromRequestParts<S> for OptionalAccount
where
    S: Send + Sync,
    AuthState: FromRef<S>,
{
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let auth = AuthState::from_ref(state);
        auth.optional_account(&parts.headers).await.map(Self)
    }
}

impl AuthState {
    pub fn new(service: Arc<AuthService>) -> Self {
        Self::with_public_base_url(service, "http://localhost:8080")
    }

    pub fn with_public_base_url(
        service: Arc<AuthService>,
        public_base_url: impl Into<String>,
    ) -> Self {
        Self {
            service,
            login_throttle: Arc::new(LoginThrottle::default()),
            public_base_url: crate::core::auth::oauth::trim_trailing_slash(&public_base_url.into()),
            public_app_url: "http://localhost:3000".to_owned(),
            workos: None,
        }
    }

    /// The frontend origin that hosts the MCP consent page.
    pub fn with_public_app_url(mut self, public_app_url: impl Into<String>) -> Self {
        self.public_app_url = crate::core::auth::oauth::trim_trailing_slash(&public_app_url.into());
        self
    }

    pub fn public_app_url(&self) -> &str {
        &self.public_app_url
    }

    pub fn with_workos(mut self, workos: Arc<dyn WorkosAuthenticator>) -> Self {
        self.workos = Some(workos);
        self
    }

    pub fn workos(&self) -> Option<&Arc<dyn WorkosAuthenticator>> {
        self.workos.as_ref()
    }

    pub fn public_base_url(&self) -> &str {
        &self.public_base_url
    }

    pub fn service(&self) -> &AuthService {
        &self.service
    }

    pub fn login_throttle(&self) -> &LoginThrottle {
        &self.login_throttle
    }

    pub async fn authenticate(&self, headers: &HeaderMap) -> Result<Account, AppError> {
        let token = bearer_token(headers).ok_or(AppError::Unauthorized)?;
        self.service.authenticate_bearer(token).await
    }

    pub async fn optional_account(&self, headers: &HeaderMap) -> Result<Option<Account>, AppError> {
        match self.authenticate(headers).await {
            Ok(account) => Ok(Some(account)),
            Err(AppError::Unauthorized) => Ok(None),
            Err(error) => Err(error),
        }
    }

    pub async fn authenticate_websocket(&self, headers: &HeaderMap) -> Result<Account, AppError> {
        let token = websocket_bearer_token(headers).ok_or(AppError::Unauthorized)?;
        self.service.authenticate_bearer(token).await
    }
}

/// Adds `WWW-Authenticate` on 401 responses so an MCP client can discover
/// the protected-resource metadata. The JSON body is left unchanged.
pub async fn attach_resource_metadata(
    State(auth): State<AuthState>,
    request: Request,
    next: Next,
) -> Response {
    let header = resource_metadata_header(auth.public_base_url());
    let mut response = next.run(request).await;
    if response.status() == StatusCode::UNAUTHORIZED
        && !response.headers().contains_key(WWW_AUTHENTICATE)
        && let Ok(value) = HeaderValue::from_str(&header)
    {
        response.headers_mut().insert(WWW_AUTHENTICATE, value);
    }
    response
}

pub fn bearer_token(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")
        .filter(|token| !token.is_empty())
}

fn websocket_bearer_token(headers: &HeaderMap) -> Option<&str> {
    let mut protocols = headers
        .get(SEC_WEBSOCKET_PROTOCOL)?
        .to_str()
        .ok()?
        .split(',')
        .map(str::trim);
    protocols.find(|protocol| *protocol == WEBSOCKET_BEARER_PROTOCOL)?;
    protocols.next().filter(|token| !token.is_empty())
}
