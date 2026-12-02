use axum::extract::FromRef;
use utoipa_axum::{router::OpenApiRouter, routes};

use crate::api::auth::AuthState;

use super::{
    handlers::{
        __path_dashboard_stats, __path_list_article_views, __path_popular_stats,
        __path_record_visit, __path_sync_stats, dashboard_stats, list_article_views, popular_stats,
        record_visit, sync_stats,
    },
    state::StatsState,
};

pub fn router<S>() -> OpenApiRouter<S>
where
    S: Clone + Send + Sync + 'static,
    AuthState: FromRef<S>,
    StatsState: FromRef<S>,
{
    OpenApiRouter::new()
        .routes(routes!(record_visit))
        .routes(routes!(popular_stats))
        .routes(routes!(dashboard_stats))
        .routes(routes!(list_article_views))
        .routes(routes!(sync_stats))
}
