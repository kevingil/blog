use axum::{
    Json,
    extract::{Query, State, rejection::JsonRejection},
};

use crate::api::response::SuccessResponse;

use super::{
    dto::{
        ArticleViewCountResponse,         ActivityResponse, PopularQuery, PopularStatsResponse, RecordVisitRequest,
        RecordVisitResponse, SyncStatsRequest, SyncStatsResponse, VisitorPlaceResponse,
        analytics_rows,
    },
    error::{StatsApiError, StatsAuthenticated},
    state::StatsState,
};

type ApiResult<T> = Result<Json<SuccessResponse<T>>, StatsApiError>;

#[utoipa::path(
    post,
    path = "/echo",
    request_body = RecordVisitRequest,
    responses(
        (status = 200, body = SuccessResponse<RecordVisitResponse>),
        (status = 400, body = crate::error::ErrorEnvelope)
    ),
    tag = "stats",
    operation_id = "recordVisit"
)]
pub async fn record_visit(
    State(state): State<StatsState>,
    body: Result<Json<RecordVisitRequest>, JsonRejection>,
) -> ApiResult<RecordVisitResponse> {
    let Json(request) = body.map_err(|_| StatsApiError::invalid_body())?;
    let article_recorded = state
        .service()
        .record(request.visitor_id, &request.path, request.zone.as_deref())
        .await?;
    Ok(Json(SuccessResponse::new(RecordVisitResponse {
        visitor_id: request.visitor_id,
        article_recorded,
    })))
}

#[utoipa::path(
    get,
    path = "/stats/popular",
    params(("limit" = Option<i64>, Query, description = "How many articles to return")),
    responses(
        (status = 200, body = SuccessResponse<PopularStatsResponse>),
        (status = 401, body = crate::error::ErrorEnvelope)
    ),
    tag = "stats",
    operation_id = "getPopularStats",
    security(("bearer_auth" = []))
)]
pub async fn popular_stats(
    State(state): State<StatsState>,
    _auth: StatsAuthenticated,
    Query(query): Query<PopularQuery>,
) -> ApiResult<PopularStatsResponse> {
    let (visitors, views, active, opened_today, articles, places, activity) =
        state.service().popular(query.limit.unwrap_or(12)).await?;
    Ok(Json(SuccessResponse::new(PopularStatsResponse {
        visitors,
        views,
        active,
        opened_today,
        articles: articles.into_iter().map(Into::into).collect(),
        places: places
            .into_iter()
            .map(VisitorPlaceResponse::from)
            .collect(),
        activity: activity.into_iter().map(ActivityResponse::from).collect(),
    })))
}

#[utoipa::path(
    get,
    path = "/stats/views",
    responses(
        (status = 200, body = SuccessResponse<Vec<ArticleViewCountResponse>>),
        (status = 401, body = crate::error::ErrorEnvelope)
    ),
    tag = "stats",
    operation_id = "listArticleViews",
    security(("bearer_auth" = []))
)]
pub async fn list_article_views(
    State(state): State<StatsState>,
    _auth: StatsAuthenticated,
) -> ApiResult<Vec<ArticleViewCountResponse>> {
    let rows = state.service().view_totals().await?;
    Ok(Json(SuccessResponse::new(
        rows.into_iter().map(Into::into).collect(),
    )))
}

#[utoipa::path(
    post,
    path = "/stats/sync",
    request_body = SyncStatsRequest,
    responses(
        (status = 200, body = SuccessResponse<SyncStatsResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 401, body = crate::error::ErrorEnvelope)
    ),
    tag = "stats",
    operation_id = "syncArticleStats",
    security(("bearer_auth" = []))
)]
pub async fn sync_stats(
    State(state): State<StatsState>,
    _auth: StatsAuthenticated,
    body: Result<Json<SyncStatsRequest>, JsonRejection>,
) -> ApiResult<SyncStatsResponse> {
    let Json(request) = body.map_err(|_| StatsApiError::invalid_body())?;
    let rows = analytics_rows(request.rows).map_err(crate::error::AppError::InvalidInput)?;
    let result = state
        .service()
        .sync_google_analytics(&request.source, rows)
        .await?;
    Ok(Json(SuccessResponse::new(SyncStatsResponse {
        updated: result.updated,
        missing: result.missing,
    })))
}
