use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct ImageAsset {
    pub id: Uuid,
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blurhash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<i32>,
    /// Resized rendition for article and page bodies. Falls back to `url`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub web_url: Option<String>,
    /// Small rendition for grids, rows, and thumbnails. Falls back to `web_url`, then `url`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview_url: Option<String>,
}

/// Which stored rendition of an upload.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VariantKind {
    Web,
    Preview,
}

impl VariantKind {
    pub const ALL: [Self; 2] = [Self::Web, Self::Preview];

    pub const fn name(self) -> &'static str {
        match self {
            Self::Web => "web",
            Self::Preview => "preview",
        }
    }

    /// Longest edge, in pixels, of this rendition.
    pub const fn max_edge(self) -> u32 {
        match self {
            Self::Web => 1600,
            Self::Preview => 480,
        }
    }

    /// Object key of this rendition for an original key.
    pub fn key_for(self, original_key: &str) -> String {
        format!(
            "{VARIANTS_PREFIX}{}/{}",
            self.name(),
            original_key.trim_start_matches('/')
        )
    }
}

/// Renditions live under this hidden prefix so the uploads browser skips them.
pub const VARIANTS_PREFIX: &str = ".variants/";

/// One generated rendition, as recorded in Postgres.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredVariant {
    pub key: String,
    pub content_type: String,
    pub byte_size: i64,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UploadFile {
    pub id: Uuid,
    pub s3_key: String,
    pub public_url: String,
    pub filename: String,
    pub directory_path: String,
    pub content_type: String,
    pub byte_size: i64,
    pub width: Option<i32>,
    pub height: Option<i32>,
    pub blurhash: Option<String>,
    pub created_by: Option<Uuid>,
    pub web: Option<StoredVariant>,
    pub preview: Option<StoredVariant>,
}

impl UploadFile {
    pub fn asset(&self) -> ImageAsset {
        let web_url = self.variant_url(self.web.as_ref());
        let preview_url = self
            .variant_url(self.preview.as_ref())
            .or_else(|| web_url.clone());
        ImageAsset {
            id: self.id,
            url: self.public_url.clone(),
            blurhash: self.blurhash.clone(),
            width: self.width,
            height: self.height,
            web_url,
            preview_url,
        }
    }

    pub fn variant(&self, kind: VariantKind) -> Option<&StoredVariant> {
        match kind {
            VariantKind::Web => self.web.as_ref(),
            VariantKind::Preview => self.preview.as_ref(),
        }
    }

    /// Public URL of a rendition. `public_url` is `<prefix>/<s3_key>`, so the
    /// rendition shares that prefix without needing the configured one here.
    fn variant_url(&self, variant: Option<&StoredVariant>) -> Option<String> {
        let variant = variant?;
        let prefix = self.public_url.strip_suffix(self.s3_key.as_str())?;
        Some(format!("{prefix}{}", variant.key))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileData {
    pub key: String,
    pub last_modified: DateTime<Utc>,
    pub size: String,
    pub size_raw: i64,
    pub url: String,
    pub is_image: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blurhash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub web_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FolderData {
    pub name: String,
    pub path: String,
    pub is_hidden: bool,
    pub last_modified: DateTime<Utc>,
    pub file_count: i32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ObjectEntry {
    pub key: String,
    pub last_modified: DateTime<Utc>,
    pub size: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ObjectListing {
    pub objects: Vec<ObjectEntry>,
    pub common_prefixes: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FileIndex {
    pub id: Uuid,
    pub s3_key: String,
    pub filename: String,
    pub directory_path: Option<String>,
    pub file_type: Option<String>,
    pub file_size: Option<i64>,
    pub content_type: Option<String>,
    pub meta_data: Option<Value>,
    pub created_at: Option<DateTime<Utc>>,
    pub updated_at: Option<DateTime<Utc>>,
}
