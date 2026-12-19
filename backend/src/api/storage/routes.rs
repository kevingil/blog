use axum::extract::{DefaultBodyLimit, FromRef};
use utoipa_axum::{router::OpenApiRouter, routes};

use crate::{api::auth::AuthState, constants::MAX_REQUEST_BODY_BYTES};

use super::{
    handlers::{
        __path_create_folder, __path_create_upload_link, __path_delete_file,
        __path_generate_blurhash, __path_import_file, __path_list_files, __path_update_folder,
        __path_upload_file, __path_upload_with_link, create_folder, create_upload_link,
        delete_file, generate_blurhash, import_file, list_files, update_folder, upload_file,
        upload_with_link,
    },
    state::StorageState,
};

pub fn router<S>() -> OpenApiRouter<S>
where
    S: Clone + Send + Sync + 'static,
    StorageState: FromRef<S>,
    AuthState: FromRef<S>,
{
    OpenApiRouter::new()
        .routes(routes!(list_files))
        .routes(routes!(upload_file))
        .routes(routes!(generate_blurhash))
        .routes(routes!(create_folder, update_folder))
        .routes(routes!(delete_file))
        .routes(routes!(import_file))
        .routes(routes!(create_upload_link))
        .routes(routes!(upload_with_link))
        // Multipart ignores RequestBodyLimitLayer and keeps a 2MB default.
        // iPhone HEIC photos are usually larger than that.
        .layer(DefaultBodyLimit::max(MAX_REQUEST_BODY_BYTES))
}
