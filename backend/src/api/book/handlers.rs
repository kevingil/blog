use axum::{
    Json,
    extract::{Path, Query, State, rejection::JsonRejection},
    http::StatusCode,
};
use uuid::Uuid;

use crate::api::response::SuccessResponse;

use super::{
    dto::{
        BookCreateRequest, BookDeletedResponse, BookListQuery, BookListResponse, BookResponse,
        BookUpdateRequest, GoodreadsSyncRequest, GoodreadsSyncResponse, ReadsSettingsResponse,
        ReadsSettingsUpdateRequest,
    },
    error::{BookApiError, BookAuthenticated},
    state::BookState,
};

type ApiResult<T> = Result<Json<SuccessResponse<T>>, BookApiError>;

fn parse_book_id(value: &str) -> Result<Uuid, BookApiError> {
    Uuid::parse_str(value)
        .map_err(|_| crate::error::AppError::InvalidInput("Invalid book ID".to_owned()).into())
}

#[utoipa::path(
    get,
    path = "/reads",
    params(BookListQuery),
    responses(
        (status = 200, body = SuccessResponse<BookListResponse>),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    tag = "reads",
    operation_id = "listPublicReads"
)]
pub async fn list_public_reads(
    State(state): State<BookState>,
    Query(query): Query<BookListQuery>,
) -> ApiResult<BookListResponse> {
    let result = state.service().list(query.into_options()).await?;
    Ok(Json(SuccessResponse::new(result.into())))
}

#[utoipa::path(
    get,
    path = "/reads/{id}",
    params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = SuccessResponse<BookResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 404, body = crate::error::ErrorEnvelope),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    tag = "reads",
    operation_id = "getPublicRead"
)]
pub async fn get_public_read(
    State(state): State<BookState>,
    Path(id): Path<String>,
) -> ApiResult<BookResponse> {
    let book = state.service().get_by_id(parse_book_id(&id)?).await?;
    Ok(Json(SuccessResponse::new(book.into())))
}

#[utoipa::path(
    get,
    path = "/dashboard/reads",
    params(BookListQuery),
    responses(
        (status = 200, body = SuccessResponse<BookListResponse>),
        (status = 401, body = crate::error::ErrorEnvelope),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "reads",
    operation_id = "listDashboardReads"
)]
pub async fn list_dashboard_reads(
    _authenticated: BookAuthenticated,
    State(state): State<BookState>,
    Query(query): Query<BookListQuery>,
) -> ApiResult<BookListResponse> {
    let result = state.service().list(query.into_options()).await?;
    Ok(Json(SuccessResponse::new(result.into())))
}

#[utoipa::path(
    post,
    path = "/dashboard/reads",
    request_body = BookCreateRequest,
    responses(
        (status = 201, body = SuccessResponse<BookResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 401, body = crate::error::ErrorEnvelope),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "reads",
    operation_id = "createRead"
)]
pub async fn create_read(
    _authenticated: BookAuthenticated,
    State(state): State<BookState>,
    payload: Result<Json<BookCreateRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<SuccessResponse<BookResponse>>), BookApiError> {
    let Json(request) = payload.map_err(|_| BookApiError::invalid_body())?;
    let book = state.service().create(request.into()).await?;
    Ok((StatusCode::CREATED, Json(SuccessResponse::new(book.into()))))
}

#[utoipa::path(
    put,
    path = "/dashboard/reads/{id}",
    params(("id" = Uuid, Path)),
    request_body = BookUpdateRequest,
    responses(
        (status = 200, body = SuccessResponse<BookResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 401, body = crate::error::ErrorEnvelope),
        (status = 404, body = crate::error::ErrorEnvelope),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "reads",
    operation_id = "updateRead"
)]
pub async fn update_read(
    _authenticated: BookAuthenticated,
    State(state): State<BookState>,
    Path(id): Path<String>,
    payload: Result<Json<BookUpdateRequest>, JsonRejection>,
) -> ApiResult<BookResponse> {
    let Json(request) = payload.map_err(|_| BookApiError::invalid_body())?;
    let book = state
        .service()
        .update(parse_book_id(&id)?, request.into())
        .await?;
    Ok(Json(SuccessResponse::new(book.into())))
}

#[utoipa::path(
    delete,
    path = "/dashboard/reads/{id}",
    params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = SuccessResponse<BookDeletedResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 401, body = crate::error::ErrorEnvelope),
        (status = 404, body = crate::error::ErrorEnvelope),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "reads",
    operation_id = "deleteRead"
)]
pub async fn delete_read(
    _authenticated: BookAuthenticated,
    State(state): State<BookState>,
    Path(id): Path<String>,
) -> ApiResult<BookDeletedResponse> {
    state.service().delete(parse_book_id(&id)?).await?;
    Ok(Json(SuccessResponse::new(BookDeletedResponse {
        deleted: true,
    })))
}

#[utoipa::path(
    put,
    path = "/dashboard/reads/settings",
    request_body = ReadsSettingsUpdateRequest,
    responses(
        (status = 200, body = SuccessResponse<ReadsSettingsResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 401, body = crate::error::ErrorEnvelope),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "reads",
    operation_id = "updateReadsSettings"
)]
pub async fn update_reads_settings(
    _authenticated: BookAuthenticated,
    State(state): State<BookState>,
    payload: Result<Json<ReadsSettingsUpdateRequest>, JsonRejection>,
) -> ApiResult<ReadsSettingsResponse> {
    let Json(request) = payload.map_err(|_| BookApiError::invalid_body())?;
    let settings = state
        .service()
        .update_settings(request.goodreads_profile_url)
        .await?;
    Ok(Json(SuccessResponse::new(settings.into())))
}

#[utoipa::path(
    post,
    path = "/dashboard/reads/sync",
    request_body = GoodreadsSyncRequest,
    responses(
        (status = 200, body = SuccessResponse<GoodreadsSyncResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 401, body = crate::error::ErrorEnvelope),
        (status = 502, body = crate::error::ErrorEnvelope),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "reads",
    operation_id = "syncGoodreads"
)]
pub async fn sync_goodreads(
    _authenticated: BookAuthenticated,
    State(state): State<BookState>,
    payload: Option<Json<GoodreadsSyncRequest>>,
) -> ApiResult<GoodreadsSyncResponse> {
    let profile_url = payload.and_then(|Json(req)| req.goodreads_profile_url);
    let result = state.service().sync_goodreads(profile_url).await?;
    Ok(Json(SuccessResponse::new(result.into())))
}
