use axum::{
    Json,
    extract::{Query, Request, State},
    http::HeaderMap,
};

use crate::{
    api::{auth::state::AuthState, response::SuccessResponse},
    error::AppError,
};

use super::{
    dto::{ValidationIssue, WorkosAuthorizeQuery, WorkosAuthorizeResponse, WorkosCallbackRequest},
    handlers::{AuthApiError, AuthResult, parse_json_and_validate},
};

#[utoipa::path(
    get,
    path = "/auth/workos/authorize",
    operation_id = "authWorkosAuthorize",
    tag = "auth",
    params(WorkosAuthorizeQuery),
    responses(
        (status = 200, body = SuccessResponse<WorkosAuthorizeResponse>),
        (status = 400, body = crate::api::auth::dto::AuthErrorResponse),
        (status = 503, body = crate::api::auth::dto::AuthErrorResponse,
            description = "WORKOS_CLIENT_ID, WORKOS_API_KEY, WORKOS_REDIRECT_URI, and WORKOS_COOKIE_SECRET are not all set")
    )
)]
pub async fn workos_authorize(
    State(state): State<AuthState>,
    Query(query): Query<WorkosAuthorizeQuery>,
) -> AuthResult<Json<SuccessResponse<WorkosAuthorizeResponse>>> {
    let provider = workos_provider(query.provider.as_deref())?;
    let workos = state.workos().ok_or_else(AuthApiError::not_configured)?;
    let authorization_url = workos.authorization_url(provider)?;
    Ok(Json(SuccessResponse::new(WorkosAuthorizeResponse {
        authorization_url,
    })))
}

#[utoipa::path(
    post,
    path = "/auth/workos/callback",
    operation_id = "authWorkosCallback",
    tag = "auth",
    request_body = WorkosCallbackRequest,
    responses(
        (status = 200, body = SuccessResponse<super::dto::LoginResponse>,
            description = "Bearer session for the linked or newly created account"),
        (status = 400, body = crate::api::auth::dto::AuthErrorResponse,
            description = "Invalid code or state, or the WorkOS email is not verified"),
        (status = 401, body = crate::api::auth::dto::AuthErrorResponse),
        (status = 409, body = crate::api::auth::dto::AuthErrorResponse),
        (status = 503, body = crate::api::auth::dto::AuthErrorResponse)
    )
)]
pub async fn workos_callback(
    State(state): State<AuthState>,
    headers: HeaderMap,
    request: Request,
) -> AuthResult<Json<SuccessResponse<super::dto::LoginResponse>>> {
    let body: WorkosCallbackRequest = parse_json_and_validate(request).await?;
    let workos = state.workos().ok_or_else(AuthApiError::not_configured)?;
    workos
        .verify_state(&body.state)
        .map_err(|error| match error {
            AppError::Unauthorized => {
                AuthApiError::unauthorized("Invalid or expired sign-in attempt")
            }
            other => other.into(),
        })?;
    let user_agent = headers
        .get(axum::http::header::USER_AGENT)
        .and_then(|value| value.to_str().ok());
    let identity = workos.exchange_code(&body.code, user_agent).await?;
    let result = state.service().login_with_workos(identity).await?;
    Ok(Json(SuccessResponse::new(result.into())))
}

fn workos_provider(value: Option<&str>) -> Result<&'static str, AuthApiError> {
    match value.map(str::trim).filter(|provider| !provider.is_empty()) {
        None | Some("authkit") => Ok("authkit"),
        Some("google" | "Google" | "GoogleOAuth") => Ok("GoogleOAuth"),
        Some("github" | "GitHub" | "GitHubOAuth") => Ok("GitHubOAuth"),
        Some("microsoft" | "Microsoft" | "MicrosoftOAuth") => Ok("MicrosoftOAuth"),
        Some("apple" | "Apple" | "AppleOAuth") => Ok("AppleOAuth"),
        Some(_) => Err(AuthApiError::validation(vec![ValidationIssue {
            field: "provider",
            message: "provider must be authkit, Google, GitHub, Microsoft, or Apple".to_owned(),
        }])),
    }
}
