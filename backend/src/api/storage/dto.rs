use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use crate::core::storage::{FileData, FolderData};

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
            id: file.id,
            blurhash: file.blurhash,
            width: file.width,
            height: file.height,
            web_url: file.web_url,
            preview_url: file.preview_url,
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
