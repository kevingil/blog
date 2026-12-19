use std::collections::HashMap;

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use uuid::Uuid;

use crate::error::AppError;

use super::{FileUsageRef, ImageAsset, UploadFile, UploadListing};

#[derive(Debug, Clone)]
pub struct AiMetadataUpdate {
    pub caption: Option<String>,
    pub description: Option<String>,
    pub tags: Vec<String>,
    pub embedding: Option<Vec<f32>>,
    pub indexed_at: Option<DateTime<Utc>>,
    pub alt_text_edited: Option<bool>,
    pub description_edited: Option<bool>,
    pub tags_edited: Option<bool>,
    pub clear_failure: bool,
}

#[derive(Debug, Clone)]
pub struct SemanticCandidate {
    pub listing: UploadListing,
    pub similarity: f32,
}

#[async_trait]
pub trait UploadRepository: Send + Sync {
    async fn upsert(&self, file: UploadFile) -> Result<UploadFile, AppError>;
    async fn find_by_id(&self, id: Uuid) -> Result<Option<UploadFile>, AppError>;
    async fn find_by_ids(&self, ids: &[Uuid]) -> Result<Vec<UploadFile>, AppError>;
    async fn find_by_keys(&self, keys: &[String]) -> Result<Vec<UploadFile>, AppError>;
    /// Rows in `directory` and its descendants, excluding rendition objects.
    ///
    /// An empty directory is the bucket root. Callers still apply
    /// `in_directory_tree` so a folder view never includes another folder's files.
    async fn list_tree(&self, directory: &str) -> Result<Vec<UploadListing>, AppError>;
    /// Insert `file` when `s3_key` is not already stored.
    ///
    /// Returns `true` when a row was inserted. An existing row is left as it
    /// is, including its blurhash, renditions, byte size, and `created_at`.
    /// `created_at` is the sort time for a row this call inserts.
    async fn insert_if_absent(
        &self,
        file: UploadFile,
        created_at: DateTime<Utc>,
    ) -> Result<bool, AppError>;
    async fn find_by_public_url(&self, url: &str) -> Result<Option<UploadFile>, AppError>;
    async fn find_by_public_urls(&self, urls: &[String]) -> Result<Vec<UploadFile>, AppError>;
    async fn delete_by_key(&self, key: &str) -> Result<(), AppError>;
    async fn is_referenced(&self, id: Uuid) -> Result<bool, AppError>;
    async fn reference_counts(&self, ids: &[Uuid]) -> Result<HashMap<Uuid, i64>, AppError> {
        let mut counts = HashMap::new();
        for &id in ids {
            if self.is_referenced(id).await? {
                counts.insert(id, 1);
            }
        }
        Ok(counts)
    }
    async fn update_ai_metadata(
        &self,
        id: Uuid,
        update: AiMetadataUpdate,
    ) -> Result<Option<UploadFile>, AppError> {
        let _ = (id, update);
        Ok(None)
    }
    async fn search_by_embedding(
        &self,
        directory: &str,
        embedding: &[f32],
        limit: usize,
    ) -> Result<Vec<SemanticCandidate>, AppError> {
        let _ = (directory, embedding, limit);
        Ok(Vec::new())
    }
    async fn list_references(&self, id: Uuid) -> Result<Vec<FileUsageRef>, AppError> {
        let _ = id;
        Ok(Vec::new())
    }
    async fn find_similar(
        &self,
        id: Uuid,
        limit: usize,
    ) -> Result<Vec<UploadListing>, AppError> {
        let _ = (id, limit);
        Ok(Vec::new())
    }
    async fn set_archived(
        &self,
        keys: &[String],
        archived: bool,
    ) -> Result<Vec<String>, AppError> {
        let _ = (keys, archived);
        Ok(Vec::new())
    }
    async fn record_enrichment_failure(
        &self,
        id: Uuid,
        attempts: i32,
    ) -> Result<(), AppError> {
        let _ = (id, attempts);
        Ok(())
    }
    async fn rename_prefix(
        &self,
        old_prefix: &str,
        new_prefix: &str,
        url_prefix: &str,
    ) -> Result<(), AppError>;
    async fn replace_body_refs(
        &self,
        owner_kind: &str,
        owner_id: Uuid,
        upload_ids: &[Uuid],
    ) -> Result<(), AppError>;
    /// Point articles that already use this image URL at the upload row.
    ///
    /// Older articles stored only `draft_image_url` / `published_image_url`.
    /// Generating a blurhash has to record the upload id or the hash disappears
    /// on the next load.
    async fn attach_unlinked_images(&self, file: &UploadFile) -> Result<(), AppError>;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedImage {
    pub url: String,
    pub upload_file_id: Option<Uuid>,
    pub image: Option<ImageAsset>,
}

pub async fn resolve_image(
    uploads: Option<&dyn UploadRepository>,
    selected_id: Option<Uuid>,
    requested_url: &str,
    current_url: &str,
    current_id: Option<Uuid>,
) -> Result<ResolvedImage, AppError> {
    if let Some(id) = selected_id {
        let uploads = uploads
            .ok_or_else(|| AppError::InvalidInput("image library is unavailable".to_owned()))?;
        let file = uploads
            .find_by_id(id)
            .await?
            .ok_or_else(|| AppError::InvalidInput("image was not found".to_owned()))?;
        return Ok(ResolvedImage {
            url: file.public_url.clone(),
            upload_file_id: Some(file.id),
            image: Some(file.asset()),
        });
    }
    let requested_url = requested_url.trim();
    if requested_url.is_empty() {
        return Ok(ResolvedImage {
            url: String::new(),
            upload_file_id: None,
            image: None,
        });
    }
    if let Some(uploads) = uploads
        && let Some(file) = uploads.find_by_public_url(requested_url).await?
    {
        return Ok(ResolvedImage {
            url: file.public_url.clone(),
            upload_file_id: Some(file.id),
            image: Some(file.asset()),
        });
    }
    let upload_file_id = (requested_url == current_url)
        .then_some(current_id)
        .flatten();
    Ok(ResolvedImage {
        url: requested_url.to_owned(),
        upload_file_id,
        image: None,
    })
}
