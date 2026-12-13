use axum::{
    Json,
    extract::{Form, Query, State},
    http::{
        HeaderMap, HeaderValue, StatusCode,
        header::{CACHE_CONTROL, LOCATION},
    },
    response::{Html, IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::core::auth::oauth::{
    AuthorizationPreview, AuthorizationRequest, OauthClientRegistration, OauthError,
    consent_page_url, resource_url, trim_trailing_slash,
};

use super::state::{AuthState, bearer_token};

#[derive(Debug, Serialize, ToSchema)]
pub struct ProtectedResourceMetadata {
    pub resource: String,
    pub authorization_servers: Vec<String>,
    pub bearer_methods_supported: Vec<String>,
    pub scopes_supported: Vec<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AuthorizationServerMetadata {
    pub issuer: String,
    pub authorization_endpoint: String,
    pub token_endpoint: String,
    pub registration_endpoint: String,
    pub response_types_supported: Vec<String>,
    pub grant_types_supported: Vec<String>,
    pub code_challenge_methods_supported: Vec<String>,
    pub token_endpoint_auth_methods_supported: Vec<String>,
    pub scopes_supported: Vec<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct OauthRegisterRequest {
    #[serde(default)]
    client_name: String,
    #[serde(default)]
    redirect_uris: Vec<String>,
    #[serde(default)]
    grant_types: Vec<String>,
    #[serde(default)]
    response_types: Vec<String>,
    token_endpoint_auth_method: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct OauthRegisterResponse {
    pub client_id: String,
    pub client_name: String,
    pub redirect_uris: Vec<String>,
    pub grant_types: Vec<String>,
    pub response_types: Vec<String>,
    pub token_endpoint_auth_method: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct OauthTokenRequest {
    #[serde(default)]
    grant_type: String,
    #[serde(default)]
    code: String,
    #[serde(default)]
    redirect_uri: String,
    #[serde(default)]
    client_id: String,
    #[serde(default)]
    code_verifier: String,
    #[serde(default)]
    refresh_token: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct OauthTokenResponse {
    pub access_token: String,
    pub token_type: &'static str,
    pub expires_in: u64,
    pub refresh_token: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct OauthErrorBody {
    pub error: &'static str,
    pub error_description: String,
}

#[derive(Debug, Deserialize, Default)]
pub struct AuthorizeParams {
    #[serde(default)]
    response_type: String,
    #[serde(default)]
    client_id: String,
    #[serde(default)]
    redirect_uri: String,
    #[serde(default)]
    code_challenge: String,
    #[serde(default)]
    code_challenge_method: String,
    #[serde(default)]
    state: String,
    #[serde(default)]
    scope: String,
}

/// The OAuth request parameters the consent page received.
#[derive(Debug, Deserialize, ToSchema)]
pub struct OauthAuthorizeRequest {
    #[serde(default)]
    response_type: String,
    #[serde(default)]
    client_id: String,
    #[serde(default)]
    redirect_uri: String,
    #[serde(default)]
    code_challenge: String,
    #[serde(default)]
    code_challenge_method: String,
    #[serde(default)]
    state: String,
    #[serde(default)]
    scope: String,
}

impl OauthAuthorizeRequest {
    fn authorization_request(&self) -> AuthorizationRequest {
        AuthorizationRequest {
            response_type: self.response_type.clone(),
            client_id: self.client_id.clone(),
            redirect_uri: self.redirect_uri.clone(),
            code_challenge: self.code_challenge.clone(),
            code_challenge_method: self.code_challenge_method.clone(),
            state: Some(self.state.clone()).filter(|state| !state.is_empty()),
            scope: Some(self.scope.clone()).filter(|scope| !scope.is_empty()),
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct OauthAuthorizePreviewResponse {
    /// Set when the request is valid and needs consent.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub client_name: Option<String>,
    /// Set when the browser must go straight back to the client.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub redirect_to: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct OauthAuthorizeDecisionRequest {
    #[serde(flatten)]
    request: OauthAuthorizeRequest,
    /// `approve` or `deny`.
    decision: String,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct OauthAuthorizeDecisionResponse {
    pub redirect_to: String,
}

fn protected_resource(base: &str) -> ProtectedResourceMetadata {
    let base = trim_trailing_slash(base);
    ProtectedResourceMetadata {
        resource: resource_url(&base),
        authorization_servers: vec![base],
        bearer_methods_supported: vec!["header".to_owned()],
        scopes_supported: vec!["mcp".to_owned()],
    }
}

fn authorization_server(base: &str) -> AuthorizationServerMetadata {
    let base = trim_trailing_slash(base);
    AuthorizationServerMetadata {
        issuer: base.clone(),
        authorization_endpoint: format!("{base}/oauth/authorize"),
        token_endpoint: format!("{base}/oauth/token"),
        registration_endpoint: format!("{base}/oauth/register"),
        response_types_supported: vec!["code".to_owned()],
        grant_types_supported: vec!["authorization_code".to_owned(), "refresh_token".to_owned()],
        code_challenge_methods_supported: vec!["S256".to_owned()],
        token_endpoint_auth_methods_supported: vec!["none".to_owned()],
        scopes_supported: vec!["mcp".to_owned()],
    }
}

#[utoipa::path(
    get,
    path = "/.well-known/oauth-protected-resource",
    operation_id = "oauthProtectedResource",
    tag = "oauth",
    description = "RFC 9728 metadata for the future /mcp resource.",
    responses((status = 200, body = ProtectedResourceMetadata))
)]
pub async fn oauth_protected_resource(
    State(state): State<AuthState>,
) -> Json<ProtectedResourceMetadata> {
    Json(protected_resource(state.public_base_url()))
}

#[utoipa::path(
    get,
    path = "/.well-known/oauth-protected-resource/mcp",
    operation_id = "oauthProtectedResourceMcp",
    tag = "oauth",
    description = "Path-aware RFC 9728 metadata for the resource URL ending in /mcp.",
    responses((status = 200, body = ProtectedResourceMetadata))
)]
pub async fn oauth_protected_resource_mcp(
    State(state): State<AuthState>,
) -> Json<ProtectedResourceMetadata> {
    Json(protected_resource(state.public_base_url()))
}

#[utoipa::path(
    get,
    path = "/.well-known/oauth-authorization-server",
    operation_id = "oauthAuthorizationServer",
    tag = "oauth",
    description = "RFC 8414 metadata for this authorization server.",
    responses((status = 200, body = AuthorizationServerMetadata))
)]
pub async fn oauth_authorization_server(
    State(state): State<AuthState>,
) -> Json<AuthorizationServerMetadata> {
    Json(authorization_server(state.public_base_url()))
}

#[utoipa::path(
    post,
    path = "/oauth/register",
    operation_id = "oauthRegisterClient",
    tag = "oauth",
    description = "RFC 7591 dynamic registration for a public client.",
    request_body = OauthRegisterRequest,
    responses(
        (status = 201, body = OauthRegisterResponse),
        (status = 400, body = OauthErrorBody)
    )
)]
pub async fn oauth_register(
    State(state): State<AuthState>,
    body: Result<Json<OauthRegisterRequest>, axum::extract::rejection::JsonRejection>,
) -> Response {
    let Ok(Json(body)) = body else {
        return oauth_failure(
            StatusCode::BAD_REQUEST,
            "invalid_client_metadata",
            "request body must be JSON",
        );
    };
    match state
        .service()
        .register_oauth_client(OauthClientRegistration {
            client_name: body.client_name,
            redirect_uris: body.redirect_uris,
            grant_types: body.grant_types,
            response_types: body.response_types,
            token_endpoint_auth_method: body.token_endpoint_auth_method,
        })
        .await
    {
        Ok(client) => (
            StatusCode::CREATED,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(OauthRegisterResponse {
                client_id: client.client_id,
                client_name: client.client_name,
                redirect_uris: client.redirect_uris,
                grant_types: client.grant_types,
                response_types: client.response_types,
                token_endpoint_auth_method: client.token_endpoint_auth_method.to_owned(),
            }),
        )
            .into_response(),
        Err(error) => oauth_error_response(error),
    }
}

#[utoipa::path(
    post,
    path = "/oauth/token",
    operation_id = "oauthToken",
    tag = "oauth",
    description = "Exchanges an authorization code or rotates a refresh token. PKCE S256 is required.",
    request_body(
        content = OauthTokenRequest,
        content_type = "application/x-www-form-urlencoded"
    ),
    responses(
        (status = 200, body = OauthTokenResponse),
        (status = 400, body = OauthErrorBody),
        (status = 401, body = OauthErrorBody)
    )
)]
pub async fn oauth_token(
    State(state): State<AuthState>,
    body: Result<Form<OauthTokenRequest>, axum::extract::rejection::FormRejection>,
) -> Response {
    let Ok(Form(body)) = body else {
        return oauth_failure(
            StatusCode::BAD_REQUEST,
            "invalid_request",
            "token request must be form-encoded",
        );
    };
    let result = match body.grant_type.as_str() {
        "authorization_code" => {
            state
                .service()
                .exchange_authorization_code(
                    &body.client_id,
                    &body.code,
                    &body.redirect_uri,
                    &body.code_verifier,
                )
                .await
        }
        "refresh_token" => {
            state
                .service()
                .refresh_oauth_token(&body.client_id, &body.refresh_token)
                .await
        }
        _ => Err(OauthError::UnsupportedGrantType),
    };
    match result {
        Ok(issued) => (
            StatusCode::OK,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(OauthTokenResponse {
                access_token: issued.access_token,
                token_type: "Bearer",
                expires_in: issued.expires_in,
                refresh_token: issued.refresh_token,
            }),
        )
            .into_response(),
        Err(error) => oauth_error_response(error),
    }
}

/// Sends the browser to the frontend consent page, where the signed-in admin
/// approves with their WorkOS session. Invalid requests fail here, before any
/// page loads, and protocol errors go back to the client's redirect URI.
pub async fn oauth_authorize_form(
    State(state): State<AuthState>,
    Query(params): Query<AuthorizeParams>,
) -> Response {
    let request = authorization_request(&params);
    match state.service().preview_authorization(&request).await {
        Ok(AuthorizationPreview::Redirect(location)) => redirect_to(&location),
        Ok(AuthorizationPreview::Consent { .. }) => {
            redirect_to(&consent_page_url(state.public_app_url(), &request))
        }
        Err(error) => authorize_error(error),
    }
}

#[utoipa::path(
    post,
    path = "/oauth/authorize/preview",
    operation_id = "oauthAuthorizePreview",
    tag = "oauth",
    description = "Checks an authorization request for the consent page. Returns the client's name, or a redirect when the request must go straight back to the client.",
    request_body = OauthAuthorizeRequest,
    responses(
        (status = 200, body = OauthAuthorizePreviewResponse),
        (status = 400, body = OauthErrorBody)
    )
)]
pub async fn oauth_authorize_preview(
    State(state): State<AuthState>,
    body: Result<Json<OauthAuthorizeRequest>, axum::extract::rejection::JsonRejection>,
) -> Response {
    let Ok(Json(body)) = body else {
        return oauth_error_response(OauthError::InvalidRequest("the request body is invalid"));
    };
    match state
        .service()
        .preview_authorization(&body.authorization_request())
        .await
    {
        Ok(AuthorizationPreview::Consent { client_name }) => Json(OauthAuthorizePreviewResponse {
            client_name: Some(client_name),
            redirect_to: None,
        })
        .into_response(),
        Ok(AuthorizationPreview::Redirect(location)) => Json(OauthAuthorizePreviewResponse {
            client_name: None,
            redirect_to: Some(location),
        })
        .into_response(),
        Err(error) => oauth_error_response(error),
    }
}

#[utoipa::path(
    post,
    path = "/oauth/authorize/decision",
    operation_id = "oauthAuthorizeDecision",
    tag = "oauth",
    description = "Approves or denies an authorization request. Requires an admin JWT session; an MCP access token cannot approve. Returns the client redirect URI to send the browser to.",
    security(("bearerAuth" = [])),
    request_body = OauthAuthorizeDecisionRequest,
    responses(
        (status = 200, body = OauthAuthorizeDecisionResponse),
        (status = 400, body = OauthErrorBody),
        (status = 401, body = OauthErrorBody),
        (status = 403, body = OauthErrorBody, description = "The account is not an admin")
    )
)]
pub async fn oauth_authorize_decision(
    State(state): State<AuthState>,
    headers: HeaderMap,
    body: Result<Json<OauthAuthorizeDecisionRequest>, axum::extract::rejection::JsonRejection>,
) -> Response {
    let Some(account) = session_from(&state, &headers).await else {
        return oauth_failure(
            StatusCode::UNAUTHORIZED,
            "unauthorized",
            "sign in to approve this request",
        );
    };
    let Ok(Json(body)) = body else {
        return oauth_error_response(OauthError::InvalidRequest("the request body is invalid"));
    };
    let request = body.request.authorization_request();
    let location = match body.decision.as_str() {
        "approve" => {
            state
                .service()
                .grant_authorization_code(&account, &request)
                .await
        }
        "deny" => match state.service().preview_authorization(&request).await {
            Ok(AuthorizationPreview::Redirect(location)) => Ok(location),
            Ok(AuthorizationPreview::Consent { .. }) => {
                Ok(crate::core::auth::oauth::authorization_error_redirect(
                    &request.redirect_uri,
                    "access_denied",
                    "The owner denied the request",
                    request.state.as_deref(),
                ))
            }
            Err(error) => Err(error),
        },
        _ => Err(OauthError::InvalidRequest(
            "decision must be approve or deny",
        )),
    };
    match location {
        Ok(redirect_to) => (
            StatusCode::OK,
            [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(OauthAuthorizeDecisionResponse { redirect_to }),
        )
            .into_response(),
        Err(error) => oauth_error_response(error),
    }
}

/// The account behind a JWT session. MCP access tokens are refused.
async fn session_from(
    state: &AuthState,
    headers: &HeaderMap,
) -> Option<crate::core::auth::Account> {
    let token = bearer_token(headers)?;
    state.service().authenticate(token).await.ok()
}

fn authorization_request(params: &AuthorizeParams) -> AuthorizationRequest {
    AuthorizationRequest {
        response_type: params.response_type.clone(),
        client_id: params.client_id.clone(),
        redirect_uri: params.redirect_uri.clone(),
        code_challenge: params.code_challenge.clone(),
        code_challenge_method: params.code_challenge_method.clone(),
        state: Some(params.state.clone()).filter(|state| !state.is_empty()),
        scope: Some(params.scope.clone()).filter(|scope| !scope.is_empty()),
    }
}

fn authorize_error(error: OauthError) -> Response {
    let (status, message) = match error {
        OauthError::InvalidClient => (
            StatusCode::BAD_REQUEST,
            "This sign-in request is not valid.",
        ),
        OauthError::InvalidRequest(message) | OauthError::InvalidRedirect(message) => {
            (StatusCode::BAD_REQUEST, message)
        }
        OauthError::AccessDenied => (StatusCode::FORBIDDEN, "An admin account is required."),
        OauthError::Internal(_)
        | OauthError::InvalidGrant
        | OauthError::InvalidClientMetadata(_)
        | OauthError::UnsupportedGrantType => (
            StatusCode::INTERNAL_SERVER_ERROR,
            "Sign-in could not be completed.",
        ),
    };
    (
        status,
        Html(page("Sign-in", &format!("<p>{}</p>", escape(message)))),
    )
        .into_response()
}

fn oauth_error_response(error: OauthError) -> Response {
    let (status, code, description) = match error {
        OauthError::InvalidRequest(description) => (
            StatusCode::BAD_REQUEST,
            "invalid_request",
            description.to_owned(),
        ),
        OauthError::InvalidClient => (
            StatusCode::UNAUTHORIZED,
            "invalid_client",
            "client_id is not registered".to_owned(),
        ),
        OauthError::InvalidGrant => (
            StatusCode::BAD_REQUEST,
            "invalid_grant",
            "the code or refresh token was rejected".to_owned(),
        ),
        OauthError::InvalidRedirect(description) => (
            StatusCode::BAD_REQUEST,
            "invalid_redirect_uri",
            description.to_owned(),
        ),
        OauthError::InvalidClientMetadata(description) => (
            StatusCode::BAD_REQUEST,
            "invalid_client_metadata",
            description.to_owned(),
        ),
        OauthError::UnsupportedGrantType => (
            StatusCode::BAD_REQUEST,
            "unsupported_grant_type",
            "grant_type must be authorization_code or refresh_token".to_owned(),
        ),
        OauthError::AccessDenied => (
            StatusCode::FORBIDDEN,
            "access_denied",
            "an admin account is required".to_owned(),
        ),
        OauthError::Internal(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            "server_error",
            "the authorization server failed".to_owned(),
        ),
    };
    oauth_failure(status, code, &description)
}

fn oauth_failure(status: StatusCode, error: &'static str, description: &str) -> Response {
    (
        status,
        [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(OauthErrorBody {
            error,
            error_description: description.to_owned(),
        }),
    )
        .into_response()
}

fn redirect_to(location: &str) -> Response {
    match HeaderValue::try_from(location) {
        Ok(value) => (StatusCode::FOUND, [(LOCATION, value)]).into_response(),
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Html(page("Sign-in", "<p>Sign-in could not be completed.</p>")),
        )
            .into_response(),
    }
}

fn page(title: &str, body: &str) -> String {
    format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"><title>{}</title></head><body><h1>{}</h1>{}</body></html>",
        escape(title),
        escape(title),
        body
    )
}

fn escape(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len());
    for character in value.chars() {
        match character {
            '&' => escaped.push_str("&amp;"),
            '<' => escaped.push_str("&lt;"),
            '>' => escaped.push_str("&gt;"),
            '"' => escaped.push_str("&quot;"),
            '\'' => escaped.push_str("&#39;"),
            _ => escaped.push(character),
        }
    }
    escaped
}
