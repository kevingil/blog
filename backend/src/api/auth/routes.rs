use axum::{extract::FromRef, routing::get};
use utoipa_axum::{router::OpenApiRouter, routes};

use super::{
    handlers::{
        __path_create_mcp_token, __path_delete_account, __path_get_account, __path_list_mcp_tokens,
        __path_login, __path_logout, __path_refresh, __path_register, __path_revoke_mcp_token,
        __path_update_account, create_mcp_token, delete_account, get_account, list_mcp_tokens,
        login, logout, refresh, register, revoke_mcp_token, update_account,
    },
    oauth::{
        __path_oauth_authorization_server, __path_oauth_authorize_decision,
        __path_oauth_authorize_preview, __path_oauth_protected_resource,
        __path_oauth_protected_resource_mcp, __path_oauth_register, __path_oauth_token,
        oauth_authorization_server, oauth_authorize_decision, oauth_authorize_form,
        oauth_authorize_preview, oauth_protected_resource, oauth_protected_resource_mcp,
        oauth_register, oauth_token,
    },
    state::AuthState,
    workos::{__path_workos_authorize, __path_workos_callback, workos_authorize, workos_callback},
};

pub fn router<S>() -> OpenApiRouter<S>
where
    S: Clone + Send + Sync + 'static,
    AuthState: FromRef<S>,
{
    OpenApiRouter::new()
        .routes(routes!(login))
        .routes(routes!(workos_authorize))
        .routes(routes!(workos_callback))
        .routes(routes!(refresh))
        .routes(routes!(register))
        .routes(routes!(logout))
        .routes(routes!(get_account, update_account))
        .routes(routes!(delete_account))
        .routes(routes!(create_mcp_token, list_mcp_tokens))
        .routes(routes!(revoke_mcp_token))
        .routes(routes!(oauth_protected_resource))
        .routes(routes!(oauth_protected_resource_mcp))
        .routes(routes!(oauth_authorization_server))
        .routes(routes!(oauth_register))
        .routes(routes!(oauth_token))
        .routes(routes!(oauth_authorize_preview))
        .routes(routes!(oauth_authorize_decision))
        .route("/oauth/authorize", get(oauth_authorize_form))
}
