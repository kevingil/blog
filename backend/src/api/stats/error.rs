use std::collections::BTreeMap;

use axum::{
    Json,
    extract::{FromRef, FromRequestParts},
    http::{StatusCode, header::AUTHORIZATION, request::Parts},
    response::{IntoResponse, Response},
};

use crate::{
    api::auth::AuthState,
    error::{AppError, ErrorEnvelope},
};

pub struct StatsApiError {
    status: StatusCode,
    body: ErrorEnvelope,
    cause: String,
}

impl StatsApiError {
    pub fn invalid_body() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "Invalid request body",
            "INVALID_INPUT",
            None,
        )
    }

    fn unauthorized(message: &'static str) -> Self {
        Self::new(StatusCode::UNAUTHORIZED, message, "UNAUTHORIZED", None)
    }

    fn new(
        status: StatusCode,
        error: impl Into<String>,
        code: &'static str,
        details: Option<BTreeMap<String, String>>,
    ) -> Self {
        let error = error.into();
        Self {
            status,
            body: ErrorEnvelope {
                error,
                code,
                details,
            },
            cause: String::new(),
        }
    }
}

impl From<AppError> for StatsApiError {
    fn from(error: AppError) -> Self {
        let cause = error.to_string();
        let mut mapped = match error {
            AppError::InvalidInput(message) => {
                Self::new(StatusCode::BAD_REQUEST, message, "INVALID_INPUT", None)
            }
            AppError::Unauthorized => Self::unauthorized("Not authenticated"),
            AppError::Forbidden => {
                Self::new(StatusCode::FORBIDDEN, "access forbidden", "FORBIDDEN", None)
            }
            AppError::NotFound => Self::new(
                StatusCode::NOT_FOUND,
                "resource not found",
                "NOT_FOUND",
                None,
            ),
            AppError::Conflict(message) => {
                Self::new(StatusCode::CONFLICT, message, "ALREADY_EXISTS", None)
            }
            AppError::Database(_) => Self::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Database error",
                "DATABASE_ERROR",
                None,
            ),
            AppError::External(_) => Self::new(
                StatusCode::BAD_GATEWAY,
                "external service operation failed",
                "EXTERNAL_SERVICE_ERROR",
                None,
            ),
            AppError::Internal(_) => Self::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Internal server error",
                "INTERNAL_ERROR",
                None,
            ),
        };
        mapped.cause = cause;
        mapped
    }
}

impl IntoResponse for StatsApiError {
    fn into_response(self) -> Response {
        crate::error::log_error_response(self.status, self.body.code, &self.cause);
        (self.status, Json(self.body)).into_response()
    }
}

pub struct StatsAuthenticated;

impl<S> FromRequestParts<S> for StatsAuthenticated
where
    S: Send + Sync,
    AuthState: FromRef<S>,
{
    type Rejection = StatsApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let header = parts
            .headers
            .get(AUTHORIZATION)
            .ok_or_else(|| StatsApiError::unauthorized("Not authenticated"))?
            .to_str()
            .map_err(|_| StatsApiError::unauthorized("Invalid token format"))?;
        if !header.starts_with("Bearer ") {
            return Err(StatsApiError::unauthorized("Invalid token format"));
        }
        AuthState::from_ref(state)
            .authenticate(&parts.headers)
            .await
            .map_err(|error| match error {
                AppError::Unauthorized => StatsApiError::unauthorized("Invalid or expired token"),
                error => error.into(),
            })?;
        Ok(Self)
    }
}
