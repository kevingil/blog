use axum::extract::FromRef;
use utoipa_axum::{router::OpenApiRouter, routes};

use crate::api::auth::AuthState;

use super::{
    handlers::{
        __path_create_read, __path_delete_read, __path_get_public_read,
        __path_list_dashboard_reads, __path_list_public_reads, __path_sync_goodreads,
        __path_update_read, __path_update_reads_settings, create_read, delete_read,
        get_public_read, list_dashboard_reads, list_public_reads, sync_goodreads, update_read,
        update_reads_settings,
    },
    state::BookState,
};

pub fn router<S>() -> OpenApiRouter<S>
where
    S: Clone + Send + Sync + 'static,
    AuthState: FromRef<S>,
    BookState: FromRef<S>,
{
    OpenApiRouter::new()
        .routes(routes!(list_public_reads))
        .routes(routes!(get_public_read))
        .routes(routes!(list_dashboard_reads, create_read))
        .routes(routes!(update_reads_settings))
        .routes(routes!(sync_goodreads))
        .routes(routes!(update_read, delete_read))
}
