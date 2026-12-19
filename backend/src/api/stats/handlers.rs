use axum::{
    Json,
    extract::{Path, Query, State, rejection::JsonRejection},
    http::HeaderMap,
};
use uuid::Uuid;

use crate::api::auth::AuthState;
use crate::api::response::SuccessResponse;
use crate::core::stats::VisitorListRequest;

use super::{
    dto::{
        ArticleViewCountResponse,         ActivityResponse, ArticleRankResponse, CountPointResponse, DashboardResponse,
        DashboardSummaryResponse, NamedCountResponse, PageRankResponse, PlaceRankResponse,
        PopularQuery, PopularStatsResponse, RecordVisitRequest,
        RecordVisitResponse, SyncStatsRequest, SyncStatsResponse, VisitorPlaceResponse,
        VisitorEventResponse, VisitorListQuery, VisitorListResponse, VisitorProfileResponse,
        VisitorSummaryResponse, analytics_rows,
    },
    error::{StatsApiError, StatsAuthenticated},
    state::StatsState,
};

type ApiResult<T> = Result<Json<SuccessResponse<T>>, StatsApiError>;

#[utoipa::path(
    post,
    path = "/metadata",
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
    State(auth): State<AuthState>,
    headers: HeaderMap,
    body: Result<Json<RecordVisitRequest>, JsonRejection>,
) -> ApiResult<RecordVisitResponse> {
    let Json(request) = body.map_err(|_| StatsApiError::invalid_body())?;
    // A signed-in browser marks itself and is never counted, even after it
    // signs out. A bad or expired token is just an anonymous visit.
    if matches!(auth.optional_account(&headers).await, Ok(Some(_))) {
        state.service().mark_staff(request.visitor_id).await?;
        return Ok(Json(SuccessResponse::new(RecordVisitResponse {
            visitor_id: request.visitor_id,
            article_recorded: false,
        })));
    }
    let article_recorded = state
        .service()
        .record(crate::core::stats::Visit {
            visitor_id: request.visitor_id,
            path: &request.path,
            zone: request.zone.as_deref(),
            referrer: request.referrer.as_deref(),
            screen: request.screen.as_deref(),
        })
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
    path = "/stats/dashboard",
    responses(
        (status = 200, body = SuccessResponse<DashboardResponse>),
        (status = 401, body = crate::error::ErrorEnvelope)
    ),
    tag = "stats",
    operation_id = "getDashboard",
    security(("bearer_auth" = []))
)]
pub async fn dashboard_stats(
    State(state): State<StatsState>,
    _auth: StatsAuthenticated,
) -> ApiResult<DashboardResponse> {
    let board = state.service().dashboard().await?;
    let summary = board.summary;
    Ok(Json(SuccessResponse::new(DashboardResponse {
        summary: DashboardSummaryResponse {
            active: summary.active,
            opens_today: summary.opens_today,
            opens_yesterday: summary.opens_yesterday,
            readers_today: summary.readers_today,
            readers_yesterday: summary.readers_yesterday,
            new_today: summary.new_today,
            new_yesterday: summary.new_yesterday,
            returning_today: summary.returning_today,
            views_today: summary.views_today,
            views_yesterday: summary.views_yesterday,
            views_site: summary.views_site,
            views_analytics: summary.views_analytics,
            readers: summary.readers,
        },
        hours: board
            .hours
            .into_iter()
            .map(|point| CountPointResponse {
                at: point.at,
                opens: point.opens,
                readers: point.readers,
            })
            .collect(),
        days: board
            .days
            .into_iter()
            .map(|point| CountPointResponse {
                at: point.at,
                opens: point.opens,
                readers: point.readers,
            })
            .collect(),
        pages: board
            .pages
            .into_iter()
            .map(|row| PageRankResponse {
                label: row.label,
                path: row.path,
                opens: row.opens,
                readers: row.readers,
            })
            .collect(),
        articles: board
            .articles
            .into_iter()
            .map(|row| ArticleRankResponse {
                id: row.id,
                slug: row.slug,
                title: row.title,
                views: row.views,
                views_today: row.views_today,
                first_party: row.first_party,
                google_analytics: row.google_analytics,
            })
            .collect(),
        places: board
            .places
            .into_iter()
            .map(|row| PlaceRankResponse {
                place: row.place,
                latitude: row.latitude,
                longitude: row.longitude,
                opens: row.opens,
                readers: row.readers,
                live: row.live,
            })
            .collect(),
        sources: board
            .sources
            .into_iter()
            .map(|row| NamedCountResponse {
                name: row.name,
                opens: row.opens,
            })
            .collect(),
        screens: board
            .screens
            .into_iter()
            .map(|row| NamedCountResponse {
                name: row.name,
                opens: row.opens,
            })
            .collect(),
        activity: board.activity.into_iter().map(ActivityResponse::from).collect(),
    })))
}

#[utoipa::path(
    get,
    path = "/stats/visitors",
    params(VisitorListQuery),
    responses(
        (status = 200, body = SuccessResponse<VisitorListResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 401, body = crate::error::ErrorEnvelope)
    ),
    tag = "stats",
    operation_id = "listVisitors",
    security(("bearerAuth" = []))
)]
pub async fn list_visitors(
    State(state): State<StatsState>,
    _auth: StatsAuthenticated,
    Query(query): Query<VisitorListQuery>,
) -> ApiResult<VisitorListResponse> {
    let request = VisitorListRequest::parse(
        query.page,
        query.limit,
        query.sort.as_deref(),
        query.order.as_deref(),
        query.date.as_deref(),
        query.q.as_deref(),
    )?;
    let page = state.service().visitors(request).await?;
    Ok(Json(SuccessResponse::new(VisitorListResponse {
        visitors: page
            .visitors
            .into_iter()
            .map(VisitorSummaryResponse::from)
            .collect(),
        total: page.total,
        page: page.page,
        limit: page.limit,
    })))
}

#[utoipa::path(
    get,
    path = "/stats/visitors/{visitor_id}",
    params(("visitor_id" = String, Path, description = "Visitor id")),
    responses(
        (status = 200, body = SuccessResponse<VisitorProfileResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 401, body = crate::error::ErrorEnvelope),
        (status = 404, body = crate::error::ErrorEnvelope)
    ),
    tag = "stats",
    operation_id = "getVisitor",
    security(("bearerAuth" = []))
)]
pub async fn get_visitor(
    State(state): State<StatsState>,
    _auth: StatsAuthenticated,
    Path(visitor_id): Path<String>,
) -> ApiResult<VisitorProfileResponse> {
    let visitor_id = Uuid::parse_str(&visitor_id).map_err(|_| {
        crate::error::AppError::InvalidInput("visitor id must be a uuid".to_owned())
    })?;
    let profile = state.service().visitor(visitor_id).await?;
    Ok(Json(SuccessResponse::new(VisitorProfileResponse {
        visitor: VisitorSummaryResponse::from(profile.visitor),
        events: profile
            .events
            .into_iter()
            .map(VisitorEventResponse::from)
            .collect(),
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
