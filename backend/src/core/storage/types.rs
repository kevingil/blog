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

/// Renditions live under this prefix. They are columns on the original row, not
/// separate library entries, so listings skip them.
pub const VARIANTS_PREFIX: &str = ".variants/";

/// True for a rendition object. Those bytes stay in the bucket and are not rows.
pub fn is_rendition_key(key: &str) -> bool {
    let key = key.trim_start_matches('/');
    key == ".variants" || key.starts_with(VARIANTS_PREFIX)
}

/// Directory that contains `key`. Folder markers (`images/album/`) belong to
/// their parent (`images`), same as a file in that folder.
pub fn parent_directory(key: &str) -> String {
    let trimmed = key.trim_end_matches('/');
    match trimmed.rsplit_once('/') {
        Some((directory, file)) if !directory.is_empty() && !file.is_empty() => {
            directory.to_owned()
        }
        _ => String::new(),
    }
}

/// File or folder name at the end of `key`.
pub fn object_filename(key: &str) -> String {
    let trimmed = key.trim_end_matches('/');
    trimmed
        .rsplit('/')
        .next()
        .filter(|name| !name.is_empty())
        .unwrap_or(trimmed)
        .to_owned()
}

/// Whether a stored row is part of the folder the uploads browser is showing.
///
/// `directory` is the folder without slashes (`images`, or empty at the root).
/// The SQL in `DieselUploadRepository::list_tree` matches these same rules.
pub fn in_directory_tree(directory: &str, directory_path: &str, key: &str) -> bool {
    if is_rendition_key(key) {
        return false;
    }
    let directory = directory.trim().trim_matches('/');
    if directory.is_empty() {
        return true;
    }
    directory_path == directory || directory_path.starts_with(&format!("{directory}/"))
}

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
    pub alt_text: Option<String>,
    pub description: Option<String>,
    pub tags: Vec<String>,
    pub indexed_at: Option<DateTime<Utc>>,
    pub alt_text_edited: bool,
    pub description_edited: bool,
    pub tags_edited: bool,
    pub enrichment_attempts: i32,
    pub enrichment_failed_at: Option<DateTime<Utc>>,
    pub archived_at: Option<DateTime<Utc>>,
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

/// One library row plus the timestamp the uploads browser sorts by.
///
/// `created_at` is when the row was inserted. The inventory backfill copies
/// the object's R2 last-modified time into it so existing pictures keep their
/// order. Later uploads use the insert time.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UploadListing {
    pub file: UploadFile,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileData {
    pub key: String,
    pub last_modified: DateTime<Utc>,
    pub size: String,
    pub size_raw: i64,
    pub url: String,
    pub is_image: bool,
    pub content_type: String,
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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alt_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub indexed_at: Option<DateTime<Utc>>,
    pub enrichment_failed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub archived_at: Option<DateTime<Utc>>,
    pub reference_count: i64,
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

/// Optional metadata and classification preference provided when uploading a file.
///
/// Visual MCP agents prefill `alt_text`, `description`, and `tags` when they can
/// inspect the image so the server stores and embeds them without invoking its
/// own vision classifier. Non-visual agents set `classify = true` so the server's
/// background classifier populates missing slots asynchronously.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct UploadMetadataInput {
    pub alt_text: Option<String>,
    pub description: Option<String>,
    pub tags: Vec<String>,
    pub classify: bool,
}

impl UploadMetadataInput {
    pub fn normalized(self) -> Self {
        let alt_text = self
            .alt_text
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let description = self
            .description
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let tags = super::normalize_tags(self.tags);
        Self {
            alt_text,
            description,
            tags,
            classify: self.classify,
        }
    }

    pub fn has_any_metadata(&self) -> bool {
        self.alt_text.is_some() || self.description.is_some() || !self.tags.is_empty()
    }

    pub fn has_all_metadata(&self) -> bool {
        self.alt_text.is_some() && self.description.is_some() && !self.tags.is_empty()
    }
}

#[cfg(test)]
mod path_tests {
    use super::{in_directory_tree, object_filename, parent_directory};

    #[test]
    fn directory_and_filename_follow_the_object_key() {
        assert_eq!(parent_directory("images/old.jpg"), "images");
        assert_eq!(object_filename("images/old.jpg"), "old.jpg");
        assert_eq!(parent_directory("photo.jpg"), "");
        assert_eq!(object_filename("photo.jpg"), "photo.jpg");
        assert_eq!(parent_directory("images/empty/"), "images");
        assert_eq!(object_filename("images/empty/"), "empty");
        assert_eq!(parent_directory("images/"), "");
        assert_eq!(object_filename("images/"), "images");
    }

    #[test]
    fn tree_membership_is_the_folder_and_its_descendants() {
        assert!(in_directory_tree("", "images", "images/a.jpg"));
        assert!(in_directory_tree("images", "images", "images/a.jpg"));
        assert!(in_directory_tree(
            "images",
            "images/zebra",
            "images/zebra/a.jpg"
        ));
        assert!(!in_directory_tree("images", "image", "image/a.jpg"));
        assert!(!in_directory_tree(
            "images",
            ".variants/web",
            ".variants/web/images/a.jpg"
        ));
    }
}
