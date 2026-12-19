use axum::{
    Json,
    extract::{
        Multipart, Path, Query, State,
        multipart::{Field, MultipartRejection},
    },
    http::StatusCode,
};

use crate::{
    api::{auth::AuthenticatedAccount, request::JsonBody, response::SuccessResponse},
    core::storage::{RecordedUpload, UploadMetadataInput, VariantKind},
    error::AppError,
};

use super::{
    dto::{
        ArchiveFilesRequest, ArchiveFilesResponse, BatchDeleteRequest, BatchDeleteResponse,
        CreateFolderRequest, CreateUploadLinkRequest, FileDataResponse, FileDetailQuery,
        FileDetailResponse, GenerateBlurhashRequest, GenerateBlurhashResponse, ImportFileRequest,
        IndexFilesRequest, IndexFilesResponse, ListFilesQuery, ListFilesResponse,
        ParseQueryRequest, ParseQueryResponse, SearchFilesRequest, SearchFilesResponse,
        StorageStatsResponse, SuccessFlagResponse, UpdateFileMetadataRequest, UpdateFolderRequest,
        UploadFileRequest, UploadFileResponse, UploadLinkResponse, UploadWithLinkRequest,
    },
    state::StorageState,
};

type ApiResult<T> = Result<Json<SuccessResponse<T>>, AppError>;

fn upload_response(recorded: RecordedUpload) -> UploadFileResponse {
    let web_url = recorded.variant_url(VariantKind::Web);
    let preview_url = recorded
        .variant_url(VariantKind::Preview)
        .or_else(|| web_url.clone());
    UploadFileResponse {
        web_url,
        preview_url,
        success: true,
        url: recorded.url,
        key: recorded.key,
        id: recorded.id,
        content_type: recorded.content_type,
        byte_size: recorded.byte_size,
        width: recorded.width,
        height: recorded.height,
        blurhash: recorded.blurhash,
        alt_text: recorded.alt_text,
        description: recorded.description,
        tags: recorded.tags,
    }
}

fn parse_multipart_tags(raw: &str) -> Vec<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    if trimmed.starts_with('[')
        && let Ok(parsed) = serde_json::from_str::<Vec<String>>(trimmed)
    {
        return parsed;
    }
    trimmed
        .split(',')
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
        .collect()
}

fn parse_multipart_bool(raw: &str) -> Option<bool> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "true" | "1" | "yes" => Some(true),
        "false" | "0" | "no" => Some(false),
        _ => None,
    }
}

/// A storage key an agent may write: relative, no `.`/`..` or empty segments,
/// and not inside the renditions folder that `put_recorded` manages.
fn writable_key(raw: &str) -> Result<String, AppError> {
    let key = raw.trim();
    let invalid = |reason: &str| AppError::InvalidInput(format!("key {reason}"));
    if key.is_empty() || key.len() > 512 {
        return Err(invalid("must be between 1 and 512 characters"));
    }
    if key.starts_with('/') || key.ends_with('/') || key.contains('\\') {
        return Err(invalid(
            "must be a relative file path such as blog/post/hero.jpg",
        ));
    }
    if key.chars().any(char::is_control) {
        return Err(invalid("must not contain control characters"));
    }
    if key
        .split('/')
        .any(|segment| segment.is_empty() || segment == "." || segment == "..")
    {
        return Err(invalid("must not contain '.', '..', or empty segments"));
    }
    if key.starts_with(crate::core::storage::VARIANTS_PREFIX.trim_end_matches('/')) {
        return Err(invalid("must not be inside the renditions folder"));
    }
    Ok(key.to_owned())
}

async fn file_bytes(field: Field<'_>) -> Result<Vec<u8>, AppError> {
    match field.bytes().await {
        Ok(bytes) => Ok(bytes.to_vec()),
        Err(error) if error.status() == StatusCode::PAYLOAD_TOO_LARGE => {
            Err(AppError::InvalidInput("File is too large".to_owned()))
        }
        Err(error) if error.status().is_client_error() => {
            Err(AppError::InvalidInput("Invalid request body".to_owned()))
        }
        Err(error) => Err(AppError::internal(error)),
    }
}

#[utoipa::path(
    get,
    path = "/storage/files",
    params(ListFilesQuery),
    responses(
        (status = 200, body = SuccessResponse<ListFilesResponse>),
        (status = 401, body = crate::error::ErrorEnvelope),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "storage",
    operation_id = "listStorageFiles"
)]
pub async fn list_files(
    _authenticated: AuthenticatedAccount,
    State(state): State<StorageState>,
    Query(query): Query<ListFilesQuery>,
) -> ApiResult<ListFilesResponse> {
    let result = state
        .service()?
        .list_files_with_options(
            query.prefix.as_deref().unwrap_or_default(),
            query.include_archived.unwrap_or(false),
        )
        .await?;
    Ok(Json(SuccessResponse::new(ListFilesResponse {
        files: result.files.into_iter().map(Into::into).collect(),
        folders: result.folders.into_iter().map(Into::into).collect(),
    })))
}

#[utoipa::path(
    post,
    path = "/storage/upload",
    request_body(content = UploadFileRequest, content_type = "multipart/form-data"),
    responses(
        (status = 200, body = SuccessResponse<UploadFileResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 401, body = crate::error::ErrorEnvelope),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "storage",
    operation_id = "uploadStorageFile"
)]
pub async fn upload_file(
    _authenticated: AuthenticatedAccount,
    State(state): State<StorageState>,
    multipart: Result<Multipart, MultipartRejection>,
) -> ApiResult<UploadFileResponse> {
    let mut multipart =
        multipart.map_err(|_| AppError::InvalidInput("Invalid request body".to_owned()))?;
    let mut key = None;
    let mut file = None;
    let mut content_type = None;
    let mut alt_text = None;
    let mut description = None;
    let mut tags = Vec::new();
    let mut classify: Option<bool> = None;
    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|_| AppError::InvalidInput("Invalid request body".to_owned()))?
    {
        match field.name() {
            Some("key") if key.is_none() => {
                key = Some(
                    field
                        .text()
                        .await
                        .map_err(|_| AppError::InvalidInput("Invalid request body".to_owned()))?,
                );
            }
            Some("file") if file.is_none() => {
                content_type = field.content_type().map(str::to_owned);
                file = Some(file_bytes(field).await?);
            }
            Some("alt_text") if alt_text.is_none() => {
                alt_text = Some(
                    field
                        .text()
                        .await
                        .map_err(|_| AppError::InvalidInput("Invalid request body".to_owned()))?,
                );
            }
            Some("description") if description.is_none() => {
                description = Some(
                    field
                        .text()
                        .await
                        .map_err(|_| AppError::InvalidInput("Invalid request body".to_owned()))?,
                );
            }
            Some("tags") if tags.is_empty() => {
                let raw = field
                    .text()
                    .await
                    .map_err(|_| AppError::InvalidInput("Invalid request body".to_owned()))?;
                tags = parse_multipart_tags(&raw);
            }
            Some("classify") if classify.is_none() => {
                let raw = field
                    .text()
                    .await
                    .map_err(|_| AppError::InvalidInput("Invalid request body".to_owned()))?;
                classify = parse_multipart_bool(&raw);
            }
            _ => {}
        }
    }
    let key = key
        .filter(|value| !value.is_empty())
        .ok_or_else(|| AppError::InvalidInput("File key is required".to_owned()))?;
    let file = file.ok_or_else(|| AppError::InvalidInput("File is required".to_owned()))?;
    let metadata = UploadMetadataInput {
        alt_text,
        description,
        tags,
        classify: classify.unwrap_or(true),
    };
    let service = state.service()?;
    let recorded = service
        .put_recorded_with_metadata(
            &key,
            content_type
                .as_deref()
                .unwrap_or("application/octet-stream"),
            file,
            Some(_authenticated.0.into_inner()),
            metadata,
        )
        .await?;
    Ok(Json(SuccessResponse::new(upload_response(recorded))))
}

#[utoipa::path(
    get,
    path = "/storage/stats",
    params(ListFilesQuery),
    responses(
        (status = 200, body = SuccessResponse<StorageStatsResponse>),
        (status = 401, body = crate::error::ErrorEnvelope),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "storage",
    operation_id = "getStorageStats",
    description = "Return aggregate library metrics: file/image counts, total storage bytes, AI indexing coverage, unused file count, and top AI tags."
)]
pub async fn get_stats(
    _authenticated: AuthenticatedAccount,
    State(state): State<StorageState>,
    Query(query): Query<ListFilesQuery>,
) -> ApiResult<StorageStatsResponse> {
    let stats = state.service()?.get_stats(query.prefix.as_deref()).await?;
    Ok(Json(SuccessResponse::new(stats.into())))
}

#[utoipa::path(
    post,
    path = "/storage/search",
    request_body = SearchFilesRequest,
    responses(
        (status = 200, body = SuccessResponse<SearchFilesResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 401, body = crate::error::ErrorEnvelope),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "storage",
    operation_id = "searchStorageFiles",
    description = "Search uploaded files and images using keyword, pgvector semantic, hybrid, or multi-step agentic AI search with optional metadata filters."
)]
pub async fn search_files(
    _authenticated: AuthenticatedAccount,
    State(state): State<StorageState>,
    JsonBody(request): JsonBody<SearchFilesRequest>,
) -> ApiResult<SearchFilesResponse> {
    let result = state.service()?.search_files(request.into()).await?;
    Ok(Json(SuccessResponse::new(result.into())))
}

#[utoipa::path(
    post,
    path = "/storage/index",
    request_body = IndexFilesRequest,
    responses(
        (status = 200, body = SuccessResponse<IndexFilesResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 401, body = crate::error::ErrorEnvelope),
        (status = 404, body = crate::error::ErrorEnvelope),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "storage",
    operation_id = "indexStorageFiles",
    description = "Run AI vision captioning, tagging, and pgvector embedding indexing on one file or a batch of unindexed images."
)]
pub async fn index_files(
    _authenticated: AuthenticatedAccount,
    State(state): State<StorageState>,
    JsonBody(request): JsonBody<IndexFilesRequest>,
) -> ApiResult<IndexFilesResponse> {
    let result = state
        .service()?
        .index_files(
            request.id,
            request.key.as_deref(),
            request.prefix.as_deref(),
            request.force,
            request.limit.unwrap_or(20),
        )
        .await?;
    Ok(Json(SuccessResponse::new(result.into())))
}

#[utoipa::path(
    patch,
    path = "/storage/metadata",
    request_body = UpdateFileMetadataRequest,
    responses(
        (status = 200, body = SuccessResponse<FileDataResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 401, body = crate::error::ErrorEnvelope),
        (status = 404, body = crate::error::ErrorEnvelope),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "storage",
    operation_id = "updateStorageFileMetadata",
    description = "Update a file's AI caption, description, and search tags and refresh its pgvector search embedding."
)]
pub async fn update_file_metadata(
    _authenticated: AuthenticatedAccount,
    State(state): State<StorageState>,
    JsonBody(request): JsonBody<UpdateFileMetadataRequest>,
) -> ApiResult<FileDataResponse> {
    let updated = state
        .service()?
        .update_file_metadata(
            request.id,
            request.key.as_deref(),
            request.alt_text,
            request.description,
            request.tags,
        )
        .await?;
    Ok(Json(SuccessResponse::new(updated.into())))
}

#[utoipa::path(
    post,
    path = "/storage/batch-delete",
    request_body = BatchDeleteRequest,
    responses(
        (status = 200, body = SuccessResponse<BatchDeleteResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 401, body = crate::error::ErrorEnvelope),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "storage",
    operation_id = "batchDeleteStorageFiles",
    description = "Delete multiple files in one request, skipping any still referenced by published or draft content and reporting per-key results."
)]
pub async fn batch_delete_files(
    _authenticated: AuthenticatedAccount,
    State(state): State<StorageState>,
    JsonBody(request): JsonBody<BatchDeleteRequest>,
) -> ApiResult<BatchDeleteResponse> {
    if request.keys.is_empty() {
        return Err(AppError::InvalidInput(
            "At least one file key is required".to_owned(),
        ));
    }
    let result = state.service()?.batch_delete_files(&request.keys).await?;
    Ok(Json(SuccessResponse::new(result.into())))
}

#[utoipa::path(
    post,
    path = "/storage/parse-query",
    request_body = ParseQueryRequest,
    responses(
        (status = 200, body = SuccessResponse<ParseQueryResponse>),
        (status = 401, body = crate::error::ErrorEnvelope),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "storage",
    operation_id = "parseStorageQuery",
    description = "Parse a natural-language file search sentence into structured filter chips plus remaining free text."
)]
pub async fn parse_query(
    _authenticated: AuthenticatedAccount,
    State(state): State<StorageState>,
    JsonBody(request): JsonBody<ParseQueryRequest>,
) -> ApiResult<ParseQueryResponse> {
    let parsed = state.service()?.parse_query(&request.query).await?;
    Ok(Json(SuccessResponse::new(parsed.into())))
}

#[utoipa::path(
    get,
    path = "/storage/file-detail",
    params(FileDetailQuery),
    responses(
        (status = 200, body = SuccessResponse<FileDetailResponse>),
        (status = 401, body = crate::error::ErrorEnvelope),
        (status = 404, body = crate::error::ErrorEnvelope),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "storage",
    operation_id = "getStorageFileDetail",
    description = "Return full details for one file, including where it is used (articles, pages, projects) and visually similar files."
)]
pub async fn get_file_detail(
    _authenticated: AuthenticatedAccount,
    State(state): State<StorageState>,
    Query(query): Query<FileDetailQuery>,
) -> ApiResult<FileDetailResponse> {
    let detail = state
        .service()?
        .get_file_detail(query.id, query.key.as_deref())
        .await?;
    Ok(Json(SuccessResponse::new(detail.into())))
}

#[utoipa::path(
    post,
    path = "/storage/archive",
    request_body = ArchiveFilesRequest,
    responses(
        (status = 200, body = SuccessResponse<ArchiveFilesResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 401, body = crate::error::ErrorEnvelope),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "storage",
    operation_id = "archiveStorageFiles",
    description = "Archive or restore one or more files without deleting object bytes or breaking references."
)]
pub async fn archive_files(
    _authenticated: AuthenticatedAccount,
    State(state): State<StorageState>,
    JsonBody(request): JsonBody<ArchiveFilesRequest>,
) -> ApiResult<ArchiveFilesResponse> {
    if request.keys.is_empty() {
        return Err(AppError::InvalidInput(
            "At least one file key is required".to_owned(),
        ));
    }
    let result = state
        .service()?
        .set_archived(&request.keys, request.archived)
        .await?;
    Ok(Json(SuccessResponse::new(result.into())))
}

#[utoipa::path(
    post,
    path = "/storage/blurhash",
    request_body = GenerateBlurhashRequest,
    responses(
        (status = 200, body = SuccessResponse<GenerateBlurhashResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 401, body = crate::error::ErrorEnvelope),
        (status = 404, body = crate::error::ErrorEnvelope),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "storage",
    operation_id = "generateStorageBlurhash"
)]
pub async fn generate_blurhash(
    _authenticated: AuthenticatedAccount,
    State(state): State<StorageState>,
    JsonBody(request): JsonBody<GenerateBlurhashRequest>,
) -> ApiResult<GenerateBlurhashResponse> {
    let service = state.service()?;
    let recorded = if let Some(id) = request.id {
        service.generate_blurhash_for_id(id).await?
    } else {
        service.generate_blurhash(&request.key).await?
    };
    let web_url = recorded.variant_url(VariantKind::Web);
    let preview_url = recorded
        .variant_url(VariantKind::Preview)
        .or_else(|| web_url.clone());
    let blurhash = recorded
        .blurhash
        .ok_or_else(|| AppError::InvalidInput("Could not read this image".to_owned()))?;
    Ok(Json(SuccessResponse::new(GenerateBlurhashResponse {
        web_url,
        preview_url,
        id: recorded.id,
        key: recorded.key,
        url: recorded.url,
        blurhash,
        width: recorded.width,
        height: recorded.height,
    })))
}

#[utoipa::path(
    delete,
    path = "/storage/{key}",
    params(("key" = String, Path)),
    responses(
        (status = 200, body = SuccessResponse<SuccessFlagResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 401, body = crate::error::ErrorEnvelope),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "storage",
    operation_id = "deleteStorageFile"
)]
pub async fn delete_file(
    _authenticated: AuthenticatedAccount,
    State(state): State<StorageState>,
    Path(key): Path<String>,
) -> ApiResult<SuccessFlagResponse> {
    if key.is_empty() {
        return Err(AppError::InvalidInput("File key is required".to_owned()));
    }
    state.service()?.delete_file(&key).await?;
    Ok(Json(SuccessResponse::new(SuccessFlagResponse {
        success: true,
    })))
}

#[utoipa::path(
    post,
    path = "/storage/folders",
    request_body = CreateFolderRequest,
    responses(
        (status = 200, body = SuccessResponse<SuccessFlagResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 401, body = crate::error::ErrorEnvelope),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "storage",
    operation_id = "createStorageFolder"
)]
pub async fn create_folder(
    _authenticated: AuthenticatedAccount,
    State(state): State<StorageState>,
    JsonBody(request): JsonBody<CreateFolderRequest>,
) -> ApiResult<SuccessFlagResponse> {
    if request.path.is_empty() {
        return Err(AppError::InvalidInput(
            "path is a required field".to_owned(),
        ));
    }
    state.service()?.create_folder(&request.path).await?;
    Ok(Json(SuccessResponse::new(SuccessFlagResponse {
        success: true,
    })))
}

#[utoipa::path(
    put,
    path = "/storage/folders",
    request_body = UpdateFolderRequest,
    responses(
        (status = 200, body = SuccessResponse<SuccessFlagResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 401, body = crate::error::ErrorEnvelope),
        (status = 500, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "storage",
    operation_id = "updateStorageFolder"
)]
pub async fn update_folder(
    _authenticated: AuthenticatedAccount,
    State(state): State<StorageState>,
    JsonBody(request): JsonBody<UpdateFolderRequest>,
) -> ApiResult<SuccessFlagResponse> {
    if request.old_path.is_empty() {
        return Err(AppError::InvalidInput(
            "oldPath is a required field".to_owned(),
        ));
    }
    if request.new_path.is_empty() {
        return Err(AppError::InvalidInput(
            "newPath is a required field".to_owned(),
        ));
    }
    state
        .service()?
        .update_folder(&request.old_path, &request.new_path)
        .await?;
    Ok(Json(SuccessResponse::new(SuccessFlagResponse {
        success: true,
    })))
}

#[utoipa::path(
    post,
    path = "/storage/import",
    request_body = ImportFileRequest,
    responses(
        (status = 200, body = SuccessResponse<UploadFileResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 401, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "storage",
    operation_id = "importStorageFile",
    description = "Download an image from a public URL and store it like an upload, with web and preview renditions and a blurhash. If you can view the image, prefill alt_text, description (1–2 sentences), and tags (3–6 lowercase tags) so the server embeds them without re-running vision. If you cannot view the image, set classify: true to trigger the server's vision classifier asynchronously. Use the returned url in article markdown or as image_url."
)]
pub async fn import_file(
    authenticated: AuthenticatedAccount,
    State(state): State<StorageState>,
    JsonBody(request): JsonBody<ImportFileRequest>,
) -> ApiResult<UploadFileResponse> {
    let mut key = writable_key(&request.key)?;
    let image = state
        .remote_images()?
        .fetch_image(request.url.trim())
        .await?;
    let file_name = key.rsplit('/').next().unwrap_or_default();
    if !file_name.contains('.') {
        key = format!("{key}.{}", image.extension);
    }
    let metadata = UploadMetadataInput {
        alt_text: request.alt_text,
        description: request.description,
        tags: request.tags,
        classify: request.classify,
    };
    let recorded = state
        .service()?
        .put_recorded_with_metadata(
            &key,
            &image.content_type,
            image.bytes,
            Some(authenticated.0.into_inner()),
            metadata,
        )
        .await?;
    Ok(Json(SuccessResponse::new(upload_response(recorded))))
}

#[utoipa::path(
    post,
    path = "/storage/upload-links",
    request_body = CreateUploadLinkRequest,
    responses(
        (status = 200, body = SuccessResponse<UploadLinkResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 401, body = crate::error::ErrorEnvelope)
    ),
    security(("bearerAuth" = [])),
    tag = "storage",
    operation_id = "createUploadLink",
    description = "Get a link, valid for 15 minutes, that stores one local file at key. If you can view the image, prefill alt_text, description (1–2 sentences), and tags (3–6 lowercase tags) in this request so the server embeds them without re-running vision; if you cannot view the image, set classify: true so the server's vision classifier runs asynchronously on upload. Send the file from a shell with `curl -F file=@photo.jpg <upload_url>`; no Authorization header is needed."
)]
pub async fn create_upload_link(
    authenticated: AuthenticatedAccount,
    State(state): State<StorageState>,
    JsonBody(request): JsonBody<CreateUploadLinkRequest>,
) -> ApiResult<UploadLinkResponse> {
    let key = writable_key(&request.key)?;
    let links = state.upload_links()?;
    let metadata = UploadMetadataInput {
        alt_text: request.alt_text,
        description: request.description,
        tags: request.tags,
        classify: request.classify,
    };
    let (token, expires_at) = links.signer.issue_with_metadata(
        &key,
        authenticated.0.into_inner(),
        chrono::Utc::now(),
        metadata,
    );
    Ok(Json(SuccessResponse::new(UploadLinkResponse {
        upload_url: format!("{}/storage/upload-links/{token}", links.public_api_url),
        key,
        expires_at,
    })))
}

#[utoipa::path(
    post,
    path = "/storage/upload-links/{token}",
    params(("token" = String, Path, description = "Token from createUploadLink")),
    request_body(content = UploadWithLinkRequest, content_type = "multipart/form-data"),
    responses(
        (status = 200, body = SuccessResponse<UploadFileResponse>),
        (status = 400, body = crate::error::ErrorEnvelope),
        (status = 401, body = crate::error::ErrorEnvelope)
    ),
    tag = "storage",
    operation_id = "uploadWithLink",
    description = "Send one file with a multipart form field named file (and optional alt_text, description, tags, classify fields if not already included in createUploadLink). Call it from a shell with curl, not from execute: execute only sends JSON."
)]
pub async fn upload_with_link(
    State(state): State<StorageState>,
    Path(token): Path<String>,
    multipart: Result<Multipart, MultipartRejection>,
) -> ApiResult<UploadFileResponse> {
    let grant = state
        .upload_links()?
        .signer
        .verify(&token, chrono::Utc::now())?;
    let mut multipart =
        multipart.map_err(|_| AppError::InvalidInput("Invalid request body".to_owned()))?;
    let mut file = None;
    let mut content_type = None;
    let mut alt_text = grant.metadata.alt_text;
    let mut description = grant.metadata.description;
    let mut tags = grant.metadata.tags;
    let mut classify = grant.metadata.classify;
    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|_| AppError::InvalidInput("Invalid request body".to_owned()))?
    {
        match field.name() {
            Some("file") if file.is_none() => {
                content_type = field.content_type().map(str::to_owned);
                file = Some(file_bytes(field).await?);
            }
            Some("alt_text") => {
                let raw = field
                    .text()
                    .await
                    .map_err(|_| AppError::InvalidInput("Invalid request body".to_owned()))?;
                if !raw.trim().is_empty() {
                    alt_text = Some(raw);
                }
            }
            Some("description") => {
                let raw = field
                    .text()
                    .await
                    .map_err(|_| AppError::InvalidInput("Invalid request body".to_owned()))?;
                if !raw.trim().is_empty() {
                    description = Some(raw);
                }
            }
            Some("tags") => {
                let raw = field
                    .text()
                    .await
                    .map_err(|_| AppError::InvalidInput("Invalid request body".to_owned()))?;
                let parsed = parse_multipart_tags(&raw);
                if !parsed.is_empty() {
                    tags = parsed;
                }
            }
            Some("classify") => {
                let raw = field
                    .text()
                    .await
                    .map_err(|_| AppError::InvalidInput("Invalid request body".to_owned()))?;
                if let Some(value) = parse_multipart_bool(&raw) {
                    classify = value;
                }
            }
            _ => {}
        }
    }
    let file = file.ok_or_else(|| AppError::InvalidInput("File is required".to_owned()))?;
    let metadata = UploadMetadataInput {
        alt_text,
        description,
        tags,
        classify,
    };
    let recorded = state
        .service()?
        .put_recorded_with_metadata(
            &grant.key,
            content_type
                .as_deref()
                .unwrap_or("application/octet-stream"),
            file,
            Some(grant.account_id),
            metadata,
        )
        .await?;
    Ok(Json(SuccessResponse::new(upload_response(recorded))))
}

#[cfg(test)]
mod tests {
    use super::writable_key;

    #[test]
    fn writable_keys_are_relative_file_paths() {
        assert_eq!(
            writable_key(" blog/post/hero.jpg ").ok().as_deref(),
            Some("blog/post/hero.jpg")
        );
        for bad in [
            "",
            "/abs.jpg",
            "dir/",
            "a/../b.jpg",
            "a//b.jpg",
            "./a.jpg",
            ".variants/web/a.jpg",
            "a\\b.jpg",
        ] {
            assert!(writable_key(bad).is_err(), "{bad:?} should be refused");
        }
    }
}
