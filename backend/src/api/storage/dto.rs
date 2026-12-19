use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use crate::core::storage::{
    AgentSearchStep, BatchDeleteFailure, BatchDeleteResult, FileData, FileSearchHit,
    FileSearchQuery, FileSearchResult, FolderData, IndexBatchResult, OrientationFilter, SearchMode,
    SearchSort, StorageStats, TagCount,
};

#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListFilesQuery {
    pub prefix: Option<String>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ListFilesResponse {
    pub files: Vec<FileDataResponse>,
    pub folders: Vec<FolderDataResponse>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct FileDataResponse {
    pub key: String,
    pub last_modified: chrono::DateTime<chrono::Utc>,
    pub size: String,
    pub size_raw: i64,
    pub url: String,
    pub is_image: bool,
    pub content_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<uuid::Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blurhash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<i32>,
    /// Resized rendition for article and page bodies.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub web_url: Option<String>,
    /// Small rendition for grids and thumbnails.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview_url: Option<String>,
    /// Concise AI-generated alt text / caption for the image.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ai_caption: Option<String>,
    /// Detailed AI-generated visual description used for semantic search.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ai_description: Option<String>,
    /// Normalized AI search tags.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ai_tags: Vec<String>,
    /// Timestamp when AI vision & embedding indexing last ran.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ai_indexed_at: Option<chrono::DateTime<chrono::Utc>>,
    /// Number of articles, pages, projects, or profiles referencing this file.
    pub reference_count: i64,
}

impl From<FileData> for FileDataResponse {
    fn from(file: FileData) -> Self {
        Self {
            key: file.key,
            last_modified: file.last_modified,
            size: file.size,
            size_raw: file.size_raw,
            url: file.url,
            is_image: file.is_image,
            content_type: file.content_type,
            id: file.id,
            blurhash: file.blurhash,
            width: file.width,
            height: file.height,
            web_url: file.web_url,
            preview_url: file.preview_url,
            ai_caption: file.ai_caption,
            ai_description: file.ai_description,
            ai_tags: file.ai_tags,
            ai_indexed_at: file.ai_indexed_at,
            reference_count: file.reference_count,
        }
    }
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct FolderDataResponse {
    pub name: String,
    pub path: String,
    pub is_hidden: bool,
    pub last_modified: chrono::DateTime<chrono::Utc>,
    pub file_count: i32,
}

impl From<FolderData> for FolderDataResponse {
    fn from(folder: FolderData) -> Self {
        Self {
            name: folder.name,
            path: folder.path,
            is_hidden: folder.is_hidden,
            last_modified: folder.last_modified,
            file_count: folder.file_count,
        }
    }
}

#[derive(Debug, Clone, ToSchema)]
pub struct UploadFileRequest {
    pub key: String,
    #[schema(value_type = String, format = Binary)]
    pub file: String,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct UploadFileResponse {
    pub success: bool,
    pub url: String,
    pub key: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<uuid::Uuid>,
    pub content_type: String,
    pub byte_size: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blurhash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub web_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview_url: Option<String>,
}

#[derive(Debug, Clone, Deserialize, ToSchema)]
pub struct GenerateBlurhashRequest {
    #[serde(default)]
    pub key: String,
    pub id: Option<uuid::Uuid>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct GenerateBlurhashResponse {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<uuid::Uuid>,
    pub key: String,
    pub url: String,
    pub blurhash: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub web_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview_url: Option<String>,
}

#[derive(Debug, Clone, Deserialize, ToSchema)]
pub struct CreateFolderRequest {
    pub path: String,
}

#[derive(Debug, Clone, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UpdateFolderRequest {
    pub old_path: String,
    pub new_path: String,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SuccessFlagResponse {
    pub success: bool,
}

/// Copy an image from a public URL into storage.
#[derive(Debug, Clone, Deserialize, ToSchema)]
pub struct ImportFileRequest {
    /// Public http(s) URL of the image.
    pub url: String,
    /// Storage key to write, such as `blog/my-article/hero.jpg`. When it has no
    /// extension, one is added from the image type.
    pub key: String,
}

/// Ask for a link that accepts one multipart upload without a bearer token.
#[derive(Debug, Clone, Deserialize, ToSchema)]
pub struct CreateUploadLinkRequest {
    /// Storage key the uploaded file will be written to, such as `blog/my-article/figure-1.png`.
    pub key: String,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct UploadLinkResponse {
    /// POST a multipart form with a `file` field here, for example
    /// `curl -F file=@figure-1.png <upload_url>`. No Authorization header is needed.
    pub upload_url: String,
    pub key: String,
    pub expires_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Debug, Clone, ToSchema)]
pub struct UploadWithLinkRequest {
    #[schema(value_type = String, format = Binary)]
    pub file: String,
}

#[derive(Debug, Clone, Copy, Default, Deserialize, Serialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum SearchModeDto {
    #[default]
    Hybrid,
    Semantic,
    Keyword,
    Agentic,
}

impl From<SearchModeDto> for SearchMode {
    fn from(mode: SearchModeDto) -> Self {
        match mode {
            SearchModeDto::Hybrid => Self::Hybrid,
            SearchModeDto::Semantic => Self::Semantic,
            SearchModeDto::Keyword => Self::Keyword,
            SearchModeDto::Agentic => Self::Agentic,
        }
    }
}

impl From<SearchMode> for SearchModeDto {
    fn from(mode: SearchMode) -> Self {
        match mode {
            SearchMode::Hybrid => Self::Hybrid,
            SearchMode::Semantic => Self::Semantic,
            SearchMode::Keyword => Self::Keyword,
            SearchMode::Agentic => Self::Agentic,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, Deserialize, Serialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum SearchSortDto {
    #[default]
    Relevance,
    Newest,
    Oldest,
    Largest,
    Smallest,
    Name,
}

impl From<SearchSortDto> for SearchSort {
    fn from(sort: SearchSortDto) -> Self {
        match sort {
            SearchSortDto::Relevance => Self::Relevance,
            SearchSortDto::Newest => Self::Newest,
            SearchSortDto::Oldest => Self::Oldest,
            SearchSortDto::Largest => Self::Largest,
            SearchSortDto::Smallest => Self::Smallest,
            SearchSortDto::Name => Self::Name,
        }
    }
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum OrientationFilterDto {
    Landscape,
    Portrait,
    Square,
}

impl From<OrientationFilterDto> for OrientationFilter {
    fn from(value: OrientationFilterDto) -> Self {
        match value {
            OrientationFilterDto::Landscape => Self::Landscape,
            OrientationFilterDto::Portrait => Self::Portrait,
            OrientationFilterDto::Square => Self::Square,
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize, ToSchema)]
pub struct SearchFilesRequest {
    #[serde(default)]
    pub query: String,
    #[serde(default)]
    pub mode: SearchModeDto,
    pub prefix: Option<String>,
    #[serde(default)]
    pub only_images: bool,
    #[serde(default)]
    pub unused_only: bool,
    #[serde(default)]
    pub indexed_only: bool,
    #[serde(default)]
    pub tags: Vec<String>,
    pub orientation: Option<OrientationFilterDto>,
    pub min_size: Option<i64>,
    pub max_size: Option<i64>,
    #[serde(default)]
    pub sort: SearchSortDto,
    pub limit: Option<usize>,
}

impl From<SearchFilesRequest> for FileSearchQuery {
    fn from(req: SearchFilesRequest) -> Self {
        Self {
            query: req.query,
            mode: req.mode.into(),
            prefix: req.prefix,
            only_images: req.only_images,
            unused_only: req.unused_only,
            indexed_only: req.indexed_only,
            tags: req.tags,
            orientation: req.orientation.map(Into::into),
            min_size: req.min_size,
            max_size: req.max_size,
            sort: req.sort.into(),
            limit: req.limit.unwrap_or(48),
        }
    }
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct FileSearchHitResponse {
    pub file: FileDataResponse,
    pub score: f32,
    pub match_reason: String,
}

impl From<FileSearchHit> for FileSearchHitResponse {
    fn from(hit: FileSearchHit) -> Self {
        Self {
            file: hit.file.into(),
            score: hit.score,
            match_reason: hit.match_reason,
        }
    }
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct AgentSearchStepResponse {
    pub tool: String,
    pub summary: String,
    pub result_count: usize,
}

impl From<AgentSearchStep> for AgentSearchStepResponse {
    fn from(step: AgentSearchStep) -> Self {
        Self {
            tool: step.tool,
            summary: step.summary,
            result_count: step.result_count,
        }
    }
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SearchFilesResponse {
    pub mode_used: SearchModeDto,
    pub fallback_used: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub answer: Option<String>,
    #[serde(default)]
    pub steps: Vec<AgentSearchStepResponse>,
    pub hits: Vec<FileSearchHitResponse>,
    pub total: usize,
}

impl From<FileSearchResult> for SearchFilesResponse {
    fn from(result: FileSearchResult) -> Self {
        Self {
            mode_used: result.mode_used.into(),
            fallback_used: result.fallback_used,
            answer: result.answer,
            steps: result.steps.into_iter().map(Into::into).collect(),
            hits: result.hits.into_iter().map(Into::into).collect(),
            total: result.total,
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize, ToSchema)]
pub struct IndexFilesRequest {
    pub id: Option<uuid::Uuid>,
    pub key: Option<String>,
    pub prefix: Option<String>,
    #[serde(default)]
    pub force: bool,
    pub limit: Option<usize>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct IndexFilesResponse {
    pub indexed: usize,
    pub skipped: usize,
    pub failed: usize,
    pub files: Vec<FileDataResponse>,
}

impl From<IndexBatchResult> for IndexFilesResponse {
    fn from(result: IndexBatchResult) -> Self {
        Self {
            indexed: result.indexed,
            skipped: result.skipped,
            failed: result.failed,
            files: result.files.into_iter().map(Into::into).collect(),
        }
    }
}

#[derive(Debug, Clone, Deserialize, ToSchema)]
pub struct UpdateFileMetadataRequest {
    pub id: Option<uuid::Uuid>,
    pub key: Option<String>,
    pub ai_caption: Option<String>,
    pub ai_description: Option<String>,
    #[serde(default)]
    pub ai_tags: Vec<String>,
}

#[derive(Debug, Clone, Deserialize, ToSchema)]
pub struct BatchDeleteRequest {
    pub keys: Vec<String>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct BatchDeleteFailureResponse {
    pub key: String,
    pub reason: String,
}

impl From<BatchDeleteFailure> for BatchDeleteFailureResponse {
    fn from(failure: BatchDeleteFailure) -> Self {
        Self {
            key: failure.key,
            reason: failure.reason,
        }
    }
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct BatchDeleteResponse {
    pub deleted: Vec<String>,
    pub failed: Vec<BatchDeleteFailureResponse>,
}

impl From<BatchDeleteResult> for BatchDeleteResponse {
    fn from(result: BatchDeleteResult) -> Self {
        Self {
            deleted: result.deleted,
            failed: result.failed.into_iter().map(Into::into).collect(),
        }
    }
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct TagCountResponse {
    pub tag: String,
    pub count: i64,
}

impl From<TagCount> for TagCountResponse {
    fn from(item: TagCount) -> Self {
        Self {
            tag: item.tag,
            count: item.count,
        }
    }
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct StorageStatsResponse {
    pub total_files: i64,
    pub total_images: i64,
    pub total_bytes: i64,
    pub indexed_images: i64,
    pub unindexed_images: i64,
    pub unused_files: i64,
    pub top_tags: Vec<TagCountResponse>,
}

impl From<StorageStats> for StorageStatsResponse {
    fn from(stats: StorageStats) -> Self {
        Self {
            total_files: stats.total_files,
            total_images: stats.total_images,
            total_bytes: stats.total_bytes,
            indexed_images: stats.indexed_images,
            unindexed_images: stats.unindexed_images,
            unused_files: stats.unused_files,
            top_tags: stats.top_tags.into_iter().map(Into::into).collect(),
        }
    }
}
