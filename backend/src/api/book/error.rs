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

pub struct BookApiError {
    status: StatusCode,
    body: ErrorEnvelope,
    cause: String,
}

impl BookApiError {
    pub fn invalid_body() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "Invalid request body",
            "INVALID_INPUT",
        )
    }

    fn unauthorized(message: &'static str) -> Self {
        Self::new(StatusCode::UNAUTHORIZED, message, "UNAUTHORIZED")
    }

    fn new(status: StatusCode, error: impl Into<String>, code: &'static str) -> Self {
        let error = error.into();
        Self {
            status,
            cause: error.clone(),
            body: ErrorEnvelope {
                error,
                code,
                details: None,
            },
        }
    }
}

impl From<AppError> for BookApiError {
    fn from(error: AppError) -> Self {
        let cause = error.to_string();
        let mut mapped = match error {
            AppError::InvalidInput(message) => {
                Self::new(StatusCode::BAD_REQUEST, message, "INVALID_INPUT")
            }
            AppError::Unauthorized => Self::unauthorized("Not authenticated"),
            AppError::Forbidden => Self::new(StatusCode::FORBIDDEN, "access forbidden", "FORBIDDEN"),
            AppError::NotFound => Self::new(StatusCode::NOT_FOUND, "resource not found", "NOT_FOUND"),
            AppError::Conflict(message) => {
                Self::new(StatusCode::CONFLICT, message, "ALREADY_EXISTS")
            }
            AppError::Database(_) => Self::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Database error",
                "DATABASE_ERROR",
            ),
            AppError::External(message) => {
                Self::new(StatusCode::BAD_GATEWAY, message, "EXTERNAL_SERVICE_ERROR")
            }
            AppError::Internal(_) => Self::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Internal server error",
                "INTERNAL_ERROR",
            ),
        };
        mapped.cause = cause;
        mapped
    }
}

impl IntoResponse for BookApiError {
    fn into_response(self) -> Response {
        crate::error::log_error_response(self.status, self.body.code, &self.cause);
        (self.status, Json(self.body)).into_response()
    }
}

pub struct BookAuthenticated;

impl<S> FromRequestParts<S> for BookAuthenticated
where
    S: Send + Sync,
    AuthState: FromRef<S>,
{
    type Rejection = BookApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let header = parts
            .headers
            .get(AUTHORIZATION)
            .ok_or_else(|| BookApiError::unauthorized("Not authenticated"))?
            .to_str()
            .map_err(|_| BookApiError::unauthorized("Invalid token format"))?;
        if !header.starts_with("Bearer ") {
            return Err(BookApiError::unauthorized("Invalid token format"));
        }
        AuthState::from_ref(state)
            .authenticate(&parts.headers)
            .await
            .map_err(|error| match error {
                AppError::Unauthorized => BookApiError::unauthorized("Invalid or expired token"),
                error => error.into(),
            })?;
        Ok(Self)
    }
}
