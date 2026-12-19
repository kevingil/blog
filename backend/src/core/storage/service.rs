use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

use async_trait::async_trait;
use chrono::{DateTime, Duration as ChronoDuration, Utc};
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;

use crate::error::AppError;

use uuid::Uuid;

use super::{
    AgentFilterInput, AgenticSearchPlanner, AiMetadataUpdate, ArchiveResult, BatchDeleteFailure,
    BatchDeleteResult, DateRangeFilter, EnrichmentQueue, FileData, FileDetailResult, FileSearchHit,
    FileSearchQuery, FileSearchResult, FolderData, ImageEmbeddingProvider, ImageVisionAnalyzer,
    IndexBatchResult, MediaTypeFilter, ObjectEntry, ObjectListing, OrientationFilter,
    ParsedSearchQuery, ProcessedImage, QueryParser, SearchMode, SearchSort, StorageAgentToolbox,
    StorageStats, StoredVariant, TagCount, UploadFile, UploadListing, UploadMetadataInput,
    UploadRepository, VariantKind, embedding_document,
    heif::{is_heif_upload, transcode_heif_to_jpeg, with_jpeg_extension},
    in_directory_tree, is_rendition_key, normalize_tags, object_filename, parent_directory,
    process_image, wants_variants,
};

const MAX_VISION_BYTES: usize = 2 * 1024 * 1024;

#[async_trait]
pub trait ObjectStore: Send + Sync {
    async fn list(&self, prefix: &str, delimiter: Option<&str>) -> Result<ObjectListing, AppError>;
    async fn put(&self, key: &str, data: Vec<u8>) -> Result<(), AppError>;
    async fn put_with_content_type(
        &self,
        key: &str,
        data: Vec<u8>,
        content_type: &str,
    ) -> Result<(), AppError> {
        let _ = content_type;
        self.put(key, data).await
    }
    async fn delete(&self, key: &str) -> Result<(), AppError>;
    async fn copy(&self, source_key: &str, destination_key: &str) -> Result<(), AppError>;
    async fn get(&self, key: &str) -> Result<Vec<u8>, AppError>;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ListResult {
    pub files: Vec<FileData>,
    pub folders: Vec<FolderData>,
}

#[derive(Clone)]
pub struct RecordedUpload {
    pub id: Option<Uuid>,
    pub key: String,
    pub url: String,
    pub content_type: String,
    pub byte_size: i64,
    pub width: Option<i32>,
    pub height: Option<i32>,
    pub blurhash: Option<String>,
    pub web: Option<StoredVariant>,
    pub preview: Option<StoredVariant>,
    pub alt_text: Option<String>,
    pub description: Option<String>,
    pub tags: Vec<String>,
}

impl RecordedUpload {
    /// Public URL of a stored rendition, beside the original's URL.
    pub fn variant_url(&self, kind: VariantKind) -> Option<String> {
        let variant = match kind {
            VariantKind::Web => self.web.as_ref(),
            VariantKind::Preview => self.preview.as_ref(),
        }?;
        let prefix = self.url.strip_suffix(self.key.as_str())?;
        Some(format!("{prefix}{}", variant.key))
    }
}

#[derive(Clone)]
pub struct StorageService {
    store: Arc<dyn ObjectStore>,
    uploads: Option<Arc<dyn UploadRepository>>,
    vision: Option<Arc<dyn ImageVisionAnalyzer>>,
    embeddings: Option<Arc<dyn ImageEmbeddingProvider>>,
    agent_planner: Option<Arc<dyn AgenticSearchPlanner>>,
    query_parser: Option<Arc<dyn QueryParser>>,
    enrichment_queue: Option<EnrichmentQueue>,
    url_prefix: Arc<str>,
    cancellation: CancellationToken,
    /// One image decode at a time. A decoded phone photo is tens of megabytes
    /// and the API runs on a small VM.
    image_permits: Arc<Semaphore>,
}

impl StorageService {
    pub fn new(
        store: Arc<dyn ObjectStore>,
        url_prefix: impl Into<Arc<str>>,
        cancellation: CancellationToken,
    ) -> Self {
        Self {
            store,
            uploads: None,
            vision: None,
            embeddings: None,
            agent_planner: None,
            query_parser: None,
            enrichment_queue: None,
            url_prefix: url_prefix.into(),
            cancellation,
            image_permits: Arc::new(Semaphore::new(1)),
        }
    }

    pub fn with_uploads(mut self, uploads: Arc<dyn UploadRepository>) -> Self {
        self.uploads = Some(uploads);
        self
    }

    pub fn with_vision_analyzer(mut self, vision: Arc<dyn ImageVisionAnalyzer>) -> Self {
        self.vision = Some(vision);
        self
    }

    pub fn with_embedding_provider(mut self, embeddings: Arc<dyn ImageEmbeddingProvider>) -> Self {
        self.embeddings = Some(embeddings);
        self
    }

    pub fn with_agentic_search_planner(
        mut self,
        agent_planner: Arc<dyn AgenticSearchPlanner>,
    ) -> Self {
        self.agent_planner = Some(agent_planner);
        self
    }

    pub fn with_query_parser(mut self, query_parser: Arc<dyn QueryParser>) -> Self {
        self.query_parser = Some(query_parser);
        self
    }

    pub fn with_enrichment_queue(mut self, queue: EnrichmentQueue) -> Self {
        self.enrichment_queue = Some(queue);
        self
    }

    pub async fn list_files(&self, prefix: &str) -> Result<ListResult, AppError> {
        self.list_files_with_options(prefix, false).await
    }

    pub async fn list_files_with_options(
        &self,
        prefix: &str,
        include_archived: bool,
    ) -> Result<ListResult, AppError> {
        let Some(uploads) = &self.uploads else {
            return Ok(ListResult {
                files: Vec::new(),
                folders: Vec::new(),
            });
        };
        let directory = prefix.trim().trim_matches('/').to_owned();
        let rows = tokio::select! {
            biased;
            () = self.cancellation.cancelled() => return Err(AppError::internal("request cancelled")),
            result = uploads.list_tree(&directory) => result?,
        };
        let rows: Vec<UploadListing> = rows
            .into_iter()
            .filter(|row| {
                row.file.s3_key.ends_with('/') || include_archived || row.file.archived_at.is_none()
            })
            .collect();
        let ids: Vec<Uuid> = rows
            .iter()
            .filter(|row| row.file.directory_path == directory && !row.file.s3_key.ends_with('/'))
            .map(|row| row.file.id)
            .collect();
        let refs = uploads.reference_counts(&ids).await?;
        Ok(library_listing(&directory, rows, &refs))
    }

    /// Record an object that is already in the bucket. Does not read, write, or
    /// delete object bytes. An existing `s3_key` is left unchanged.
    pub async fn record_existing_object(&self, object: &ObjectEntry) -> Result<bool, AppError> {
        if object.key.is_empty() || is_rendition_key(&object.key) {
            return Ok(false);
        }
        let uploads = self
            .uploads
            .as_ref()
            .ok_or_else(|| AppError::InvalidInput("image library is unavailable".to_owned()))?;
        let is_folder = object.key.ends_with('/');
        let file = UploadFile {
            id: Uuid::new_v4(),
            s3_key: object.key.clone(),
            public_url: public_url(&self.url_prefix, &object.key),
            filename: object_filename(&object.key),
            directory_path: parent_directory(&object.key),
            content_type: if is_folder {
                "application/x-directory".to_owned()
            } else {
                content_type_for(&object.key, "application/octet-stream")
            },
            byte_size: object.size.max(0),
            width: None,
            height: None,
            blurhash: None,
            created_by: None,
            web: None,
            preview: None,
            alt_text: None,
            description: None,
            tags: Vec::new(),
            indexed_at: None,
            alt_text_edited: false,
            description_edited: false,
            tags_edited: false,
            enrichment_attempts: 0,
            enrichment_failed_at: None,
            archived_at: None,
        };
        uploads.insert_if_absent(file, object.last_modified).await
    }

    pub async fn upload_file(&self, key: &str, data: Vec<u8>) -> Result<(), AppError> {
        self.put_recorded(key, "application/octet-stream", data, None)
            .await
            .map(|_| ())
    }

    pub async fn put_recorded(
        &self,
        key: &str,
        content_type: &str,
        data: Vec<u8>,
        created_by: Option<Uuid>,
    ) -> Result<RecordedUpload, AppError> {
        self.put_recorded_with_metadata(
            key,
            content_type,
            data,
            created_by,
            UploadMetadataInput {
                classify: true,
                ..Default::default()
            },
        )
        .await
    }

    pub async fn put_recorded_with_metadata(
        &self,
        key: &str,
        content_type: &str,
        data: Vec<u8>,
        created_by: Option<Uuid>,
        metadata: UploadMetadataInput,
    ) -> Result<RecordedUpload, AppError> {
        if key.is_empty() || key.ends_with('/') {
            return self.put_folder_marker(key).await;
        }
        let metadata = metadata.normalized();
        let mut data = data;
        let mut key = key.to_owned();
        let mut content_type = content_type_for(&key, content_type);
        if is_heif_upload(&key, &content_type, &data) {
            let _permit = tokio::select! {
                biased;
                () = self.cancellation.cancelled() => return Err(AppError::internal("request cancelled")),
                permit = self.image_permits.acquire() => permit.map_err(AppError::internal)?,
            };
            let converted = tokio::select! {
                biased;
                () = self.cancellation.cancelled() => return Err(AppError::internal("request cancelled")),
                result = transcode_heif_to_jpeg(&data) => result?,
            };
            data = converted;
            key = with_jpeg_extension(&key);
            content_type = "image/jpeg".to_owned();
        }
        let byte_size = i64::try_from(data.len()).unwrap_or(i64::MAX);
        let (data, processed) = if is_raster_image(&key, &content_type) {
            self.process(data, wants_variants(&key, &content_type))
                .await?
        } else {
            (data, None)
        };
        tokio::select! {
            biased;
            () = self.cancellation.cancelled() => return Err(AppError::internal("request cancelled")),
            result = self.store.put_with_content_type(&key, data, &content_type) => result?,
        }
        let existing = self.existing(&key).await?;
        let (web, preview) = match &processed {
            Some(processed) => {
                self.store_variants(&key, processed, existing.as_ref())
                    .await?
            }
            None => {
                self.remove_variants(&key, existing.as_ref()).await?;
                (None, None)
            }
        };
        let blurhash = processed.as_ref().and_then(|image| image.blurhash.clone());
        let width = processed.as_ref().map(|image| image.width);
        let height = processed.as_ref().map(|image| image.height);
        let url = public_url(&self.url_prefix, &key);
        let saved_upload = if key.is_empty() || key.ends_with('/') {
            None
        } else if let Some(uploads) = &self.uploads {
            let filename = object_filename(&key);
            let saved = uploads
                .upsert(UploadFile {
                    id: existing.as_ref().map_or_else(Uuid::new_v4, |file| file.id),
                    s3_key: key.clone(),
                    public_url: url.clone(),
                    filename,
                    directory_path: parent_directory(&key),
                    content_type: content_type.clone(),
                    byte_size,
                    width,
                    height,
                    blurhash: blurhash.clone(),
                    created_by,
                    web: web.clone(),
                    preview: preview.clone(),
                    alt_text: metadata.alt_text.clone().or_else(|| {
                        existing.as_ref().and_then(|file| {
                            if metadata.classify && !file.alt_text_edited {
                                None
                            } else {
                                file.alt_text.clone()
                            }
                        })
                    }),
                    description: metadata.description.clone().or_else(|| {
                        existing.as_ref().and_then(|file| {
                            if metadata.classify && !file.description_edited {
                                None
                            } else {
                                file.description.clone()
                            }
                        })
                    }),
                    tags: if !metadata.tags.is_empty() {
                        metadata.tags.clone()
                    } else {
                        existing
                            .as_ref()
                            .map(|file| {
                                if metadata.classify && !file.tags_edited {
                                    Vec::new()
                                } else {
                                    file.tags.clone()
                                }
                            })
                            .unwrap_or_default()
                    },
                    indexed_at: existing.as_ref().and_then(|file| file.indexed_at),
                    alt_text_edited: existing.as_ref().is_some_and(|file| file.alt_text_edited),
                    description_edited: existing
                        .as_ref()
                        .is_some_and(|file| file.description_edited),
                    tags_edited: existing.as_ref().is_some_and(|file| file.tags_edited),
                    enrichment_attempts: existing
                        .as_ref()
                        .map_or(0, |file| file.enrichment_attempts),
                    enrichment_failed_at: existing
                        .as_ref()
                        .and_then(|file| file.enrichment_failed_at),
                    archived_at: existing.as_ref().and_then(|file| file.archived_at),
                })
                .await?;
            Some(saved)
        } else {
            None
        };
        // Enrich asynchronously in the background: upload never waits on vision or embeddings.
        // - If `classify` is requested and any slot is still missing, run our vision classifier
        //   to fill missing slots and then compute the embedding.
        // - If all slots are already prefilled (e.g. by a visual MCP agent), skip vision and
        //   only compute the text embedding so semantic search and Similar files work.
        // - If `classify` is false and no metadata was provided, do not run vision.
        if let Some(saved) = saved_upload.as_ref()
            && is_raster_image(&key, &content_type)
            && let Some(queue) = &self.enrichment_queue
        {
            let has_missing_slots =
                saved.alt_text.is_none() || saved.description.is_none() || saved.tags.is_empty();
            if metadata.classify && has_missing_slots {
                queue.enqueue(saved.id);
            } else if saved.alt_text.is_some()
                || saved.description.is_some()
                || !saved.tags.is_empty()
            {
                queue.enqueue_embed_only(saved.id);
            }
        }
        let (id, saved_alt_text, saved_description, saved_tags) = match saved_upload {
            Some(file) => (Some(file.id), file.alt_text, file.description, file.tags),
            None => (
                None,
                metadata.alt_text,
                metadata.description,
                metadata.tags,
            ),
        };
        Ok(RecordedUpload {
            id,
            key,
            url,
            content_type,
            byte_size,
            width,
            height,
            blurhash,
            web,
            preview,
            alt_text: saved_alt_text,
            description: saved_description,
            tags: saved_tags,
        })
    }

    /// Decode an image once on a blocking thread and build its blurhash and
    /// renditions without cloning the raw upload buffer. Returns `None` for
    /// bytes that do not decode.
    async fn process(
        &self,
        data: Vec<u8>,
        make_variants: bool,
    ) -> Result<(Vec<u8>, Option<ProcessedImage>), AppError> {
        let _permit = tokio::select! {
            biased;
            () = self.cancellation.cancelled() => return Err(AppError::internal("request cancelled")),
            permit = self.image_permits.acquire() => permit.map_err(AppError::internal)?,
        };
        // The blocking task cannot be interrupted; it is bounded by one decode
        // and its result is awaited here (or dropped on cancellation).
        let task = tokio::task::spawn_blocking(move || {
            let processed = process_image(&data, make_variants);
            (data, processed)
        });
        tokio::select! {
            biased;
            () = self.cancellation.cancelled() => Err(AppError::internal("request cancelled")),
            joined = task => joined.map_err(AppError::internal),
        }
    }

    async fn existing(&self, key: &str) -> Result<Option<UploadFile>, AppError> {
        match &self.uploads {
            Some(uploads) => Ok(uploads
                .find_by_keys(&[key.to_owned()])
                .await?
                .into_iter()
                .next()),
            None => Ok(None),
        }
    }

    /// Write each generated rendition beside the original, and delete any
    /// rendition recorded earlier that this pass no longer produces.
    async fn store_variants(
        &self,
        key: &str,
        processed: &ProcessedImage,
        existing: Option<&UploadFile>,
    ) -> Result<(Option<StoredVariant>, Option<StoredVariant>), AppError> {
        let mut web = None;
        let mut preview = None;
        for kind in VariantKind::ALL {
            let variant_key = kind.key_for(key);
            let Some(encoded) = processed.variants.iter().find(|v| v.kind == kind) else {
                if existing.and_then(|file| file.variant(kind)).is_some() {
                    self.delete_object(&variant_key).await?;
                }
                continue;
            };
            let stored = StoredVariant {
                key: variant_key.clone(),
                content_type: encoded.content_type.to_owned(),
                byte_size: i64::try_from(encoded.bytes.len()).unwrap_or(i64::MAX),
                width: i32::try_from(encoded.width).unwrap_or(i32::MAX),
                height: i32::try_from(encoded.height).unwrap_or(i32::MAX),
            };
            tokio::select! {
                biased;
                () = self.cancellation.cancelled() => return Err(AppError::internal("request cancelled")),
                result = self.store.put_with_content_type(
                    &variant_key,
                    encoded.bytes.clone(),
                    encoded.content_type,
                ) => result?,
            }
            match kind {
                VariantKind::Web => web = Some(stored),
                VariantKind::Preview => preview = Some(stored),
            }
        }
        Ok((web, preview))
    }

    async fn remove_variants(
        &self,
        key: &str,
        existing: Option<&UploadFile>,
    ) -> Result<(), AppError> {
        for kind in VariantKind::ALL {
            if existing.and_then(|file| file.variant(kind)).is_some() {
                self.delete_object(&kind.key_for(key)).await?;
            }
        }
        Ok(())
    }

    async fn delete_object(&self, key: &str) -> Result<(), AppError> {
        tokio::select! {
            biased;
            () = self.cancellation.cancelled() => Err(AppError::internal("request cancelled")),
            result = self.store.delete(key) => result,
        }
    }

    /// Re-read an original from storage and rebuild its blurhash, dimensions,
    /// and web/preview renditions. The dashboard's "generate blurhash" action
    /// and the media backfill both use this.
    pub async fn generate_blurhash(&self, key: &str) -> Result<RecordedUpload, AppError> {
        let key = key.trim();
        if key.is_empty() || key.ends_with('/') {
            return Err(AppError::InvalidInput("File key is required".to_owned()));
        }
        let content_type = content_type_for(key, "application/octet-stream");
        if !is_raster_image(key, &content_type) {
            return Err(AppError::InvalidInput(
                "Blurhash can only be generated for images".to_owned(),
            ));
        }
        let bytes = tokio::select! {
            biased;
            () = self.cancellation.cancelled() => return Err(AppError::internal("request cancelled")),
            result = self.store.get(key) => result?,
        };
        let byte_size = i64::try_from(bytes.len()).unwrap_or(i64::MAX);
        let existing = self.existing(key).await?;
        let saved_content_type = existing
            .as_ref()
            .map(|file| file.content_type.clone())
            .unwrap_or_else(|| content_type.clone());
        let (_, processed) = self
            .process(bytes, wants_variants(key, &saved_content_type))
            .await?;
        let processed =
            processed.ok_or_else(|| AppError::InvalidInput("Could not read this image".to_owned()))?;
        let hash = processed
            .blurhash
            .clone()
            .ok_or_else(|| AppError::InvalidInput("Could not read this image".to_owned()))?;
        let (web, preview) = self
            .store_variants(key, &processed, existing.as_ref())
            .await?;
        let url = public_url(&self.url_prefix, key);
        let saved_size = existing
            .as_ref()
            .map(|file| file.byte_size)
            .unwrap_or(byte_size);
        let id = if let Some(uploads) = &self.uploads {
            let saved = uploads
                .upsert(UploadFile {
                    id: existing
                        .as_ref()
                        .map(|file| file.id)
                        .unwrap_or_else(Uuid::new_v4),
                    s3_key: key.to_owned(),
                    public_url: url.clone(),
                    filename: object_filename(key),
                    directory_path: parent_directory(key),
                    content_type: saved_content_type.clone(),
                    byte_size: saved_size,
                    width: Some(processed.width),
                    height: Some(processed.height),
                    blurhash: Some(hash.clone()),
                    created_by: existing.as_ref().and_then(|file| file.created_by),
                    web: web.clone(),
                    preview: preview.clone(),
                    alt_text: existing.as_ref().and_then(|file| file.alt_text.clone()),
                    description: existing
                        .as_ref()
                        .and_then(|file| file.description.clone()),
                    tags: existing
                        .as_ref()
                        .map(|file| file.tags.clone())
                        .unwrap_or_default(),
                    indexed_at: existing.as_ref().and_then(|file| file.indexed_at),
                    alt_text_edited: existing.as_ref().is_some_and(|file| file.alt_text_edited),
                    description_edited: existing
                        .as_ref()
                        .is_some_and(|file| file.description_edited),
                    tags_edited: existing.as_ref().is_some_and(|file| file.tags_edited),
                    enrichment_attempts: existing
                        .as_ref()
                        .map_or(0, |file| file.enrichment_attempts),
                    enrichment_failed_at: existing
                        .as_ref()
                        .and_then(|file| file.enrichment_failed_at),
                    archived_at: existing.as_ref().and_then(|file| file.archived_at),
                })
                .await?;
            uploads.attach_unlinked_images(&saved).await?;
            Some(saved.id)
        } else {
            None
        };
        Ok(RecordedUpload {
            id,
            key: key.to_owned(),
            url,
            content_type: saved_content_type,
            byte_size: saved_size,
            width: Some(processed.width),
            height: Some(processed.height),
            blurhash: Some(hash),
            web,
            preview,
            alt_text: existing.as_ref().and_then(|file| file.alt_text.clone()),
            description: existing.as_ref().and_then(|file| file.description.clone()),
            tags: existing
                .as_ref()
                .map(|file| file.tags.clone())
                .unwrap_or_default(),
        })
    }

    pub async fn generate_blurhash_for_id(&self, id: Uuid) -> Result<RecordedUpload, AppError> {
        let uploads = self
            .uploads
            .as_ref()
            .ok_or_else(|| AppError::InvalidInput("image library is unavailable".to_owned()))?;
        let file = uploads.find_by_id(id).await?.ok_or(AppError::NotFound)?;
        self.generate_blurhash(&file.s3_key).await
    }

    pub async fn delete_file(&self, key: &str) -> Result<(), AppError> {
        if let Some(uploads) = &self.uploads
            && let Some(file) = uploads
                .find_by_keys(&[key.to_owned()])
                .await?
                .into_iter()
                .next()
            && uploads.is_referenced(file.id).await?
        {
            return Err(AppError::Conflict(
                "this file is still used by a page".to_owned(),
            ));
        }
        let existing = self.existing(key).await?;
        self.delete_object(key).await?;
        self.remove_variants(key, existing.as_ref()).await?;
        if let Some(uploads) = &self.uploads {
            uploads.delete_by_key(key).await?;
        }
        Ok(())
    }

    pub async fn create_folder(&self, path: &str) -> Result<(), AppError> {
        let key = if path.ends_with('/') {
            path.to_owned()
        } else {
            format!("{path}/")
        };
        self.upload_file(&key, Vec::new()).await
    }

    pub async fn update_folder(&self, old_path: &str, new_path: &str) -> Result<(), AppError> {
        self.move_prefix(old_path, new_path).await?;
        for kind in VariantKind::ALL {
            self.move_prefix(&kind.key_for(old_path), &kind.key_for(new_path))
                .await?;
        }
        if let Some(uploads) = &self.uploads {
            uploads
                .rename_prefix(old_path, new_path, &self.url_prefix)
                .await?;
        }
        Ok(())
    }

    async fn move_prefix(&self, old_path: &str, new_path: &str) -> Result<(), AppError> {
        let listing = tokio::select! {
            biased;
            () = self.cancellation.cancelled() => return Err(AppError::internal("request cancelled")),
            result = self.store.list(old_path, None) => result?,
        };
        for object in listing.objects {
            if self.cancellation.is_cancelled() {
                return Err(AppError::internal("request cancelled"));
            }
            let new_key = object.key.replacen(old_path, new_path, 1);
            tokio::select! {
                biased;
                () = self.cancellation.cancelled() => return Err(AppError::internal("request cancelled")),
                result = self.store.copy(&object.key, &new_key) => result?,
            }
            tokio::select! {
                biased;
                () = self.cancellation.cancelled() => return Err(AppError::internal("request cancelled")),
                result = self.store.delete(&object.key) => result?,
            }
        }
        Ok(())
    }

    pub async fn batch_delete_files(&self, keys: &[String]) -> Result<BatchDeleteResult, AppError> {
        let mut result = BatchDeleteResult::default();
        for key in keys {
            let trimmed = key.trim();
            if trimmed.is_empty() {
                continue;
            }
            match self.delete_file(trimmed).await {
                Ok(()) => result.deleted.push(trimmed.to_owned()),
                Err(error) => result.failed.push(BatchDeleteFailure {
                    key: trimmed.to_owned(),
                    reason: error.to_string(),
                }),
            }
        }
        Ok(result)
    }

    pub async fn get_stats(&self, prefix: Option<&str>) -> Result<StorageStats, AppError> {
        let Some(uploads) = &self.uploads else {
            return Ok(StorageStats::default());
        };
        let directory = prefix.unwrap_or_default().trim().trim_matches('/');
        let rows = uploads.list_tree(directory).await?;
        let files: Vec<&UploadListing> = rows
            .iter()
            .filter(|row| {
                !row.file.s3_key.ends_with('/')
                    && in_directory_tree(directory, &row.file.directory_path, &row.file.s3_key)
            })
            .collect();
        let ids: Vec<Uuid> = files.iter().map(|row| row.file.id).collect();
        let refs = uploads.reference_counts(&ids).await?;
        let mut stats = StorageStats::default();
        let mut tag_counts: HashMap<String, i64> = HashMap::new();
        for row in files {
            if row.file.archived_at.is_some() {
                stats.archived_files += 1;
                continue;
            }
            stats.total_files += 1;
            stats.total_bytes += row.file.byte_size.max(0);
            let is_img = is_image_like(&row.file);
            if is_img {
                stats.total_images += 1;
                if row.file.indexed_at.is_some() {
                    stats.indexed_images += 1;
                } else {
                    stats.unindexed_images += 1;
                }
            }
            if refs.get(&row.file.id).copied().unwrap_or(0) == 0 {
                stats.unused_files += 1;
            }
            for tag in &row.file.tags {
                *tag_counts.entry(tag.clone()).or_insert(0) += 1;
            }
        }
        let mut top_tags: Vec<TagCount> = tag_counts
            .into_iter()
            .map(|(tag, count)| TagCount { tag, count })
            .collect();
        top_tags.sort_by(|left, right| {
            right
                .count
                .cmp(&left.count)
                .then_with(|| left.tag.cmp(&right.tag))
        });
        top_tags.truncate(24);
        stats.top_tags = top_tags;
        Ok(stats)
    }

    pub async fn update_file_metadata(
        &self,
        id: Option<Uuid>,
        key: Option<&str>,
        caption: Option<String>,
        description: Option<String>,
        tags: Vec<String>,
    ) -> Result<FileData, AppError> {
        let uploads = self
            .uploads
            .as_ref()
            .ok_or_else(|| AppError::InvalidInput("image library is unavailable".to_owned()))?;
        let file = self.resolve_upload(id, key).await?;
        let caption = caption
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let description = description
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let tags = normalize_tags(tags);
        let doc = embedding_document(
            &file.filename,
            &file.directory_path,
            caption.as_deref(),
            description.as_deref(),
            &tags,
        );
        let embedding = if let Some(provider) = &self.embeddings
            && !doc.is_empty()
        {
            match provider.generate_embedding(&doc).await {
                Ok(vector) => Some(vector),
                Err(error) => {
                    tracing::warn!(key = %file.s3_key, %error, "failed to refresh embedding on metadata update");
                    None
                }
            }
        } else {
            None
        };
        let indexed_at = if embedding.is_some()
            || caption.is_some()
            || description.is_some()
            || !tags.is_empty()
        {
            Some(Utc::now())
        } else {
            None
        };
        let caption_changed = caption != file.alt_text;
        let description_changed = description != file.description;
        let tags_changed = tags != file.tags;
        let updated = uploads
            .update_ai_metadata(
                file.id,
                AiMetadataUpdate {
                    caption,
                    description,
                    tags,
                    embedding,
                    indexed_at,
                    alt_text_edited: caption_changed.then_some(true),
                    description_edited: description_changed.then_some(true),
                    tags_edited: tags_changed.then_some(true),
                    clear_failure: true,
                },
            )
            .await?
            .ok_or(AppError::NotFound)?;
        let refs = uploads.reference_counts(&[updated.id]).await?;
        Ok(file_data_from(
            &UploadListing {
                created_at: Utc::now(),
                file: updated,
            },
            &refs,
        ))
    }

    pub async fn get_file_detail(
        &self,
        id: Option<Uuid>,
        key: Option<&str>,
    ) -> Result<FileDetailResult, AppError> {
        let uploads = self
            .uploads
            .as_ref()
            .ok_or_else(|| AppError::InvalidInput("image library is unavailable".to_owned()))?;
        let file = self.resolve_upload(id, key).await?;
        let used_in = uploads.list_references(file.id).await?;
        let similar_rows = uploads.find_similar(file.id, 6).await?;
        let mut all_ids = vec![file.id];
        all_ids.extend(similar_rows.iter().map(|row| row.file.id));
        let refs = uploads.reference_counts(&all_ids).await?;
        let similar = similar_rows
            .iter()
            .map(|row| file_data_from(row, &refs))
            .collect();
        let file_data = file_data_from(
            &UploadListing {
                created_at: Utc::now(),
                file,
            },
            &refs,
        );
        Ok(FileDetailResult {
            file: file_data,
            used_in,
            similar,
        })
    }

    pub async fn set_archived(
        &self,
        keys: &[String],
        archived: bool,
    ) -> Result<ArchiveResult, AppError> {
        let uploads = self
            .uploads
            .as_ref()
            .ok_or_else(|| AppError::InvalidInput("image library is unavailable".to_owned()))?;
        let clean: Vec<String> = keys
            .iter()
            .map(|k| k.trim().to_owned())
            .filter(|k| !k.is_empty())
            .collect();
        let updated = uploads.set_archived(&clean, archived).await?;
        Ok(ArchiveResult { updated, archived })
    }

    pub async fn parse_query(&self, query: &str) -> Result<ParsedSearchQuery, AppError> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(ParsedSearchQuery::default());
        }
        let Some(parser) = &self.query_parser else {
            return Ok(ParsedSearchQuery {
                filters: Default::default(),
                free_text: trimmed.to_owned(),
            });
        };
        let folders = if let Some(uploads) = &self.uploads {
            let rows = uploads.list_tree("").await.unwrap_or_default();
            let mut set = std::collections::BTreeSet::new();
            for row in rows {
                if let Some(name) = child_folder_name("", &row.file)
                    && !name.starts_with('.')
                {
                    set.insert(name);
                }
            }
            set.into_iter().collect::<Vec<_>>()
        } else {
            Vec::new()
        };
        match parser
            .parse_query(trimmed, &folders, self.cancellation.child_token())
            .await
        {
            Ok(parsed) => {
                // Privacy: log only structured filters produced, never the raw query text.
                tracing::info!(filters = ?parsed.filters, "parsed file search filters");
                Ok(parsed)
            }
            Err(error) => {
                tracing::warn!(%error, "query parser unavailable; falling back to free text");
                Ok(ParsedSearchQuery {
                    filters: Default::default(),
                    free_text: trimmed.to_owned(),
                })
            }
        }
    }

    pub async fn enrich_upload_by_id(&self, id: Uuid) -> Result<UploadFile, AppError> {
        self.enrich_upload_by_id_with_mode(id, true).await
    }

    pub async fn enrich_upload_by_id_with_mode(
        &self,
        id: Uuid,
        run_vision: bool,
    ) -> Result<UploadFile, AppError> {
        let file = self.resolve_upload(Some(id), None).await?;
        self.index_upload_with_bytes(&file, None, run_vision, false)
            .await
    }

    pub async fn record_enrichment_failure(&self, id: Uuid, attempts: i32) -> Result<(), AppError> {
        let Some(uploads) = &self.uploads else {
            return Ok(());
        };
        uploads.record_enrichment_failure(id, attempts).await
    }

    pub async fn index_files(
        &self,
        id: Option<Uuid>,
        key: Option<&str>,
        prefix: Option<&str>,
        force: bool,
        limit: usize,
    ) -> Result<IndexBatchResult, AppError> {
        let uploads = self
            .uploads
            .as_ref()
            .ok_or_else(|| AppError::InvalidInput("image library is unavailable".to_owned()))?;
        let mut result = IndexBatchResult::default();
        if id.is_some() || key.is_some_and(|value| !value.trim().is_empty()) {
            let file = self.resolve_upload(id, key).await?;
            let updated = self
                .index_upload_with_bytes(&file, None, true, force)
                .await?;
            let refs = uploads.reference_counts(&[updated.id]).await?;
            result.indexed = 1;
            result.files.push(file_data_from(
                &UploadListing {
                    created_at: Utc::now(),
                    file: updated,
                },
                &refs,
            ));
            return Ok(result);
        }
        let directory = prefix.unwrap_or_default().trim().trim_matches('/');
        let max_items = limit.clamp(1, 50);
        let rows = uploads.list_tree(directory).await?;
        let mut candidates = Vec::new();
        for row in rows {
            if row.file.s3_key.ends_with('/')
                || !in_directory_tree(directory, &row.file.directory_path, &row.file.s3_key)
            {
                continue;
            }
            if !is_image_like(&row.file) {
                continue;
            }
            if !force && row.file.indexed_at.is_some() {
                result.skipped += 1;
                continue;
            }
            candidates.push(row);
            if candidates.len() >= max_items {
                break;
            }
        }
        let mut indexed_rows = Vec::new();
        for row in candidates {
            if self.cancellation.is_cancelled() {
                break;
            }
            match self
                .index_upload_with_bytes(&row.file, None, true, force)
                .await
            {
                Ok(updated) => {
                    result.indexed += 1;
                    indexed_rows.push(UploadListing {
                        created_at: row.created_at,
                        file: updated,
                    });
                }
                Err(error) => {
                    tracing::warn!(key = %row.file.s3_key, %error, "failed to AI-index upload");
                    result.failed += 1;
                }
            }
        }
        let ids: Vec<Uuid> = indexed_rows.iter().map(|row| row.file.id).collect();
        let refs = uploads.reference_counts(&ids).await?;
        result.files = indexed_rows
            .iter()
            .map(|row| file_data_from(row, &refs))
            .collect();
        Ok(result)
    }

    pub async fn search_files(&self, query: FileSearchQuery) -> Result<FileSearchResult, AppError> {
        let Some(_) = &self.uploads else {
            return Ok(FileSearchResult {
                mode_used: query.mode,
                fallback_used: false,
                answer: None,
                steps: Vec::new(),
                hits: Vec::new(),
                total: 0,
            });
        };
        let limit = if query.limit == 0 {
            48
        } else {
            query.limit.min(200)
        };
        let trimmed_query = query.query.trim();
        if query.mode == SearchMode::Agentic && !trimmed_query.is_empty() {
            if let Some(planner) = &self.agent_planner {
                let toolbox: Arc<dyn StorageAgentToolbox> =
                    Arc::new(StorageToolbox { service: self.clone() });
                match planner
                    .search(
                        trimmed_query,
                        query.prefix.as_deref(),
                        toolbox,
                        self.cancellation.child_token(),
                    )
                    .await
                {
                    Ok(output) => {
                        return self.hydrate_agentic_result(output, &query, limit).await;
                    }
                    Err(error) => {
                        tracing::warn!(%error, "agentic file search failed; falling back to hybrid");
                        let mut fallback = self
                            .run_hybrid_search(
                                FileSearchQuery {
                                    mode: SearchMode::Hybrid,
                                    limit,
                                    ..query
                                },
                                true,
                            )
                            .await?;
                        fallback.answer = Some(
                            "Agentic search was unavailable, so results fell back to hybrid semantic + keyword search."
                                .to_owned(),
                        );
                        return Ok(fallback);
                    }
                }
            } else {
                let mut fallback = self
                    .run_hybrid_search(
                        FileSearchQuery {
                            mode: SearchMode::Hybrid,
                            limit,
                            ..query
                        },
                        true,
                    )
                    .await?;
                fallback.answer = Some(
                    "Agentic planner is not configured; using hybrid semantic + keyword search."
                        .to_owned(),
                );
                return Ok(fallback);
            }
        }
        self.run_hybrid_search(
            FileSearchQuery { limit, ..query },
            false,
        )
        .await
    }

    async fn hydrate_agentic_result(
        &self,
        output: super::AgenticSearchOutput,
        query: &FileSearchQuery,
        limit: usize,
    ) -> Result<FileSearchResult, AppError> {
        let Some(uploads) = &self.uploads else {
            return Ok(FileSearchResult {
                mode_used: SearchMode::Agentic,
                fallback_used: false,
                answer: Some(output.answer),
                steps: output.steps,
                hits: Vec::new(),
                total: 0,
            });
        };
        let directory = query.prefix.as_deref().unwrap_or_default().trim().trim_matches('/');
        let all_rows = uploads.list_tree(directory).await?;
        let ids: Vec<Uuid> = all_rows
            .iter()
            .filter(|row| !row.file.s3_key.ends_with('/'))
            .map(|row| row.file.id)
            .collect();
        let refs = uploads.reference_counts(&ids).await?;
        let by_key: HashMap<String, FileData> = all_rows
            .iter()
            .filter(|row| {
                !row.file.s3_key.ends_with('/')
                    && in_directory_tree(directory, &row.file.directory_path, &row.file.s3_key)
            })
            .map(|row| (row.file.s3_key.clone(), file_data_from(row, &refs)))
            .collect();

        let mut hits = Vec::new();
        let total_selected = output.selections.len().max(1);
        for (idx, selection) in output.selections.into_iter().enumerate() {
            if let Some(file) = by_key.get(&selection.key)
                && matches_filters(file, query)
            {
                let rank_score = 1.0 - (idx as f32 / (total_selected as f32 + 1.0)) * 0.35;
                hits.push(FileSearchHit {
                    file: file.clone(),
                    score: rank_score,
                    match_reason: if selection.reason.trim().is_empty() {
                        "Selected by search agent".to_owned()
                    } else {
                        selection.reason
                    },
                });
            }
            if hits.len() >= limit {
                break;
            }
        }
        // If the agent synthesized an answer but returned no valid keys, supplement with hybrid search.
        if hits.is_empty() {
            let hybrid = self
                .run_hybrid_search(
                    FileSearchQuery {
                        mode: SearchMode::Hybrid,
                        limit,
                        ..query.clone()
                    },
                    false,
                )
                .await?;
            hits = hybrid.hits;
        }
        let total = hits.len();
        Ok(FileSearchResult {
            mode_used: SearchMode::Agentic,
            fallback_used: false,
            answer: if output.answer.trim().is_empty() {
                None
            } else {
                Some(output.answer)
            },
            steps: output.steps,
            hits,
            total,
        })
    }

    async fn run_hybrid_search(
        &self,
        query: FileSearchQuery,
        fallback_used: bool,
    ) -> Result<FileSearchResult, AppError> {
        let Some(uploads) = &self.uploads else {
            return Ok(FileSearchResult {
                mode_used: query.mode,
                fallback_used,
                answer: None,
                steps: Vec::new(),
                hits: Vec::new(),
                total: 0,
            });
        };
        let directory = query.prefix.as_deref().unwrap_or_default().trim().trim_matches('/');
        let rows = uploads.list_tree(directory).await?;
        let file_rows: Vec<UploadListing> = rows
            .into_iter()
            .filter(|row| {
                !row.file.s3_key.ends_with('/')
                    && in_directory_tree(directory, &row.file.directory_path, &row.file.s3_key)
            })
            .collect();
        let ids: Vec<Uuid> = file_rows.iter().map(|row| row.file.id).collect();
        let refs = uploads.reference_counts(&ids).await?;

        let trimmed = query.query.trim();
        let mut semantic_scores: HashMap<Uuid, f32> = HashMap::new();
        let mut mode_used = query.mode;
        let mut did_fallback = fallback_used;

        if !trimmed.is_empty() && matches!(query.mode, SearchMode::Hybrid | SearchMode::Semantic) {
            if let Some(provider) = &self.embeddings {
                match provider.generate_embedding(trimmed).await {
                    Ok(vector) => {
                        let candidates = uploads
                            .search_by_embedding(directory, &vector, query.limit.saturating_mul(3).max(60))
                            .await?;
                        for candidate in candidates {
                            semantic_scores.insert(candidate.listing.file.id, candidate.similarity);
                        }
                    }
                    Err(error) => {
                        tracing::warn!(%error, "query embedding failed; falling back to keyword search");
                        mode_used = SearchMode::Keyword;
                        did_fallback = true;
                    }
                }
            } else {
                mode_used = SearchMode::Keyword;
                did_fallback = true;
            }
        }

        let terms: Vec<String> = trimmed
            .to_ascii_lowercase()
            .split(|ch: char| !ch.is_alphanumeric() && ch != '-' && ch != '_')
            .filter(|term| !term.is_empty())
            .map(str::to_owned)
            .collect();

        let mut hits = Vec::new();
        for row in file_rows {
            let file = file_data_from(&row, &refs);
            if !matches_filters(&file, &query) {
                continue;
            }
            if trimmed.is_empty() {
                hits.push(FileSearchHit {
                    file,
                    score: 1.0,
                    match_reason: "Matches active filters".to_owned(),
                });
                continue;
            }
            let sem = semantic_scores.get(&row.file.id).copied().unwrap_or(0.0);
            let (kw_score, kw_reason) = keyword_score(&file, &terms, trimmed);
            let (score, reason) = match mode_used {
                SearchMode::Semantic => {
                    if sem <= 0.15 {
                        continue;
                    }
                    (sem, plain_description_reason(&file))
                }
                SearchMode::Keyword => {
                    if kw_score <= 0.0 {
                        continue;
                    }
                    (kw_score, kw_reason)
                }
                SearchMode::Hybrid | SearchMode::Agentic => {
                    let combined = if sem > 0.0 && kw_score > 0.0 {
                        (sem * 0.65 + kw_score * 0.35).min(1.0)
                    } else if sem > 0.0 {
                        sem * 0.85
                    } else {
                        kw_score * 0.75
                    };
                    if combined < 0.18 && kw_score <= 0.0 {
                        continue;
                    }
                    let reason = if !kw_reason.is_empty() {
                        kw_reason
                    } else {
                        plain_description_reason(&file)
                    };
                    (combined, reason)
                }
            };
            hits.push(FileSearchHit {
                file,
                score,
                match_reason: reason,
            });
        }

        sort_hits(&mut hits, query.sort);
        let total = hits.len();
        hits.truncate(query.limit);
        Ok(FileSearchResult {
            mode_used,
            fallback_used: did_fallback,
            answer: None,
            steps: Vec::new(),
            hits,
            total,
        })
    }

    async fn resolve_upload(&self, id: Option<Uuid>, key: Option<&str>) -> Result<UploadFile, AppError> {
        let uploads = self
            .uploads
            .as_ref()
            .ok_or_else(|| AppError::InvalidInput("image library is unavailable".to_owned()))?;
        if let Some(id) = id {
            return uploads.find_by_id(id).await?.ok_or(AppError::NotFound);
        }
        let key = key
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| AppError::InvalidInput("File id or key is required".to_owned()))?;
        uploads
            .find_by_keys(&[key.to_owned()])
            .await?
            .into_iter()
            .next()
            .ok_or(AppError::NotFound)
    }

    async fn index_upload_with_bytes(
        &self,
        file: &UploadFile,
        provided_bytes: Option<(&[u8], &str)>,
        run_vision: bool,
        overwrite_existing: bool,
    ) -> Result<UploadFile, AppError> {
        let uploads = self
            .uploads
            .as_ref()
            .ok_or_else(|| AppError::InvalidInput("image library is unavailable".to_owned()))?;
        let mut caption = file.alt_text.clone();
        let mut description = file.description.clone();
        let mut tags = file.tags.clone();

        let needs_alt_text = !file.alt_text_edited && (overwrite_existing || caption.is_none());
        let needs_description =
            !file.description_edited && (overwrite_existing || description.is_none());
        let needs_tags = !file.tags_edited && (overwrite_existing || tags.is_empty());

        if run_vision
            && (needs_alt_text || needs_description || needs_tags)
            && let Some(vision) = &self.vision
            && is_image_like(file)
        {
            let fetched;
            let (bytes, mime): (&[u8], &str) = if let Some((bytes, mime)) = provided_bytes {
                (bytes, mime)
            } else {
                let (object_key, mime) = if let Some(preview) = &file.preview {
                    (preview.key.as_str(), preview.content_type.as_str())
                } else if let Some(web) = &file.web {
                    (web.key.as_str(), web.content_type.as_str())
                } else {
                    (file.s3_key.as_str(), file.content_type.as_str())
                };
                fetched = self.store.get(object_key).await?;
                if fetched.len() > MAX_VISION_BYTES {
                    return Err(AppError::InvalidInput(
                        "Image is too large for vision indexing without a preview rendition; generate blurhash/renditions first"
                            .to_owned(),
                    ));
                }
                (&fetched, mime)
            };
            let analysis = vision
                .analyze_image(bytes, mime, &file.filename, &file.directory_path)
                .await?;
            // User edits always win; prefilled slots are preserved unless explicitly forced.
            if needs_alt_text {
                caption = Some(analysis.caption.trim().to_owned()).filter(|v| !v.is_empty());
            }
            if needs_description {
                description =
                    Some(analysis.description.trim().to_owned()).filter(|v| !v.is_empty());
            }
            if needs_tags {
                tags = normalize_tags(analysis.tags);
            }
        }

        let doc = embedding_document(
            &file.filename,
            &file.directory_path,
            caption.as_deref(),
            description.as_deref(),
            &tags,
        );
        let embedding = if let Some(provider) = &self.embeddings
            && !doc.is_empty()
        {
            Some(provider.generate_embedding(&doc).await?)
        } else {
            None
        };
        let indexed_at = Some(Utc::now());
        uploads
            .update_ai_metadata(
                file.id,
                AiMetadataUpdate {
                    caption,
                    description,
                    tags,
                    embedding,
                    indexed_at,
                    alt_text_edited: None,
                    description_edited: None,
                    tags_edited: None,
                    clear_failure: true,
                },
            )
            .await?
            .ok_or(AppError::NotFound)
    }

    pub fn url_prefix(&self) -> &str {
        &self.url_prefix
    }

    async fn put_folder_marker(&self, key: &str) -> Result<RecordedUpload, AppError> {
        let content_type = "application/x-directory";
        tokio::select! {
            biased;
            () = self.cancellation.cancelled() => return Err(AppError::internal("request cancelled")),
            result = self.store.put_with_content_type(key, Vec::new(), content_type) => result?,
        }
        let url = public_url(&self.url_prefix, key);
        if !key.is_empty()
            && let Some(uploads) = &self.uploads
        {
            uploads
                .insert_if_absent(
                    UploadFile {
                        id: Uuid::new_v4(),
                        s3_key: key.to_owned(),
                        public_url: url.clone(),
                        filename: object_filename(key),
                        directory_path: parent_directory(key),
                        content_type: content_type.to_owned(),
                        byte_size: 0,
                        width: None,
                        height: None,
                        blurhash: None,
                        created_by: None,
                        web: None,
                        preview: None,
                        alt_text: None,
                        description: None,
                        tags: Vec::new(),
                        indexed_at: None,
                        alt_text_edited: false,
                        description_edited: false,
                        tags_edited: false,
                        enrichment_attempts: 0,
                        enrichment_failed_at: None,
                        archived_at: None,
                    },
                    Utc::now(),
                )
                .await?;
        }
        Ok(RecordedUpload {
            id: None,
            key: key.to_owned(),
            url,
            content_type: content_type.to_owned(),
            byte_size: 0,
            width: None,
            height: None,
            blurhash: None,
            web: None,
            preview: None,
            alt_text: None,
            description: None,
            tags: Vec::new(),
        })
    }
}

struct StorageToolbox {
    service: StorageService,
}

#[async_trait]
impl StorageAgentToolbox for StorageToolbox {
    async fn library_overview(&self, prefix: Option<&str>) -> Result<serde_json::Value, AppError> {
        let stats = self.service.get_stats(prefix).await?;
        let listing = self.service.list_files(prefix.unwrap_or_default()).await?;
        Ok(serde_json::json!({
            "stats": stats,
            "folders": listing.folders.into_iter().map(|folder| serde_json::json!({
                "name": folder.name,
                "path": folder.path,
                "file_count": folder.file_count,
            })).collect::<Vec<_>>(),
        }))
    }

    async fn semantic_search(
        &self,
        query: &str,
        prefix: Option<&str>,
        limit: usize,
    ) -> Result<Vec<FileSearchHit>, AppError> {
        let result = self
            .service
            .run_hybrid_search(
                FileSearchQuery {
                    query: query.to_owned(),
                    mode: SearchMode::Hybrid,
                    prefix: prefix.map(str::to_owned),
                    limit: limit.clamp(1, 24),
                    ..FileSearchQuery::default()
                },
                false,
            )
            .await?;
        Ok(result.hits)
    }

    async fn filter_files(&self, filter: AgentFilterInput) -> Result<Vec<FileSearchHit>, AppError> {
        let limit = filter.limit.unwrap_or(20).clamp(1, 30);
        let result = self
            .service
            .run_hybrid_search(
                FileSearchQuery {
                    query: String::new(),
                    mode: SearchMode::Keyword,
                    prefix: filter.prefix,
                    only_images: filter.only_images,
                    unused_only: filter.unused_only,
                    tags: filter.tags,
                    orientation: filter.orientation,
                    min_size: filter.min_size,
                    max_size: filter.max_size,
                    sort: SearchSort::Newest,
                    limit: 200,
                    ..FileSearchQuery::default()
                },
                false,
            )
            .await?;
        let mut hits = result.hits;
        if let Some(min_width) = filter.min_width {
            hits.retain(|hit| hit.file.width.is_some_and(|width| width >= min_width));
        }
        hits.truncate(limit);
        Ok(hits)
    }
}

fn is_image_like(file: &UploadFile) -> bool {
    is_raster_image(&file.s3_key, &file.content_type)
        || file.content_type.starts_with("image/")
        || is_image_file(&file.s3_key.to_ascii_lowercase())
}

fn matches_filters(file: &FileData, query: &FileSearchQuery) -> bool {
    // Archive filter: default hides archived files unless explicitly requested.
    match query.archived.or(Some(false)) {
        Some(false) if file.archived_at.is_some() => return false,
        Some(true) if file.archived_at.is_none() => return false,
        _ => {}
    }
    let is_img = file.is_image || file.content_type.starts_with("image/");
    let is_doc = file.content_type.starts_with("application/pdf")
        || file.content_type.starts_with("text/")
        || file.key.to_ascii_lowercase().ends_with(".pdf")
        || file.key.to_ascii_lowercase().ends_with(".md")
        || file.key.to_ascii_lowercase().ends_with(".txt");
    if query.only_images && !is_img {
        return false;
    }
    match query.media_type {
        MediaTypeFilter::All => {}
        MediaTypeFilter::Images if !is_img => return false,
        MediaTypeFilter::Documents if !is_doc => return false,
        MediaTypeFilter::Other if is_img || is_doc => return false,
        _ => {}
    }
    let effective_used = query.used.or_else(|| query.unused_only.then_some(false));
    match effective_used {
        Some(false) if file.reference_count > 0 => return false,
        Some(true) if file.reference_count == 0 => return false,
        _ => {}
    }
    if query.indexed_only && file.indexed_at.is_none() {
        return false;
    }
    if let Some(range) = query.date_range {
        let cutoff = match range {
            DateRangeFilter::Today => Utc::now() - ChronoDuration::hours(24),
            DateRangeFilter::Last7Days => Utc::now() - ChronoDuration::days(7),
            DateRangeFilter::Last30Days => Utc::now() - ChronoDuration::days(30),
            DateRangeFilter::LastYear => Utc::now() - ChronoDuration::days(365),
        };
        if file.last_modified < cutoff {
            return false;
        }
    }
    if let Some(min_size) = query.min_size
        && file.size_raw < min_size
    {
        return false;
    }
    if let Some(max_size) = query.max_size
        && file.size_raw > max_size
    {
        return false;
    }
    if let Some(orientation) = query.orientation {
        let (Some(w), Some(h)) = (file.width, file.height) else {
            return false;
        };
        let matches = match orientation {
            OrientationFilter::Landscape => w > h,
            OrientationFilter::Portrait => h > w,
            OrientationFilter::Square => w == h,
        };
        if !matches {
            return false;
        }
    }
    if !query.tags.is_empty() {
        let wanted = normalize_tags(query.tags.clone());
        let has_all = wanted
            .iter()
            .all(|tag| file.tags.iter().any(|existing| existing == tag));
        if !has_all {
            return false;
        }
    }
    true
}

fn plain_description_reason(file: &FileData) -> String {
    if let Some(desc) = file
        .alt_text
        .as_deref()
        .or(file.description.as_deref())
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        let snippet: String = desc.chars().take(72).collect();
        if desc.chars().count() > 72 {
            format!("Described as: {snippet}…")
        } else {
            format!("Described as: {snippet}")
        }
    } else if !file.tags.is_empty() {
        format!("Tagged: {}", file.tags.iter().take(3).cloned().collect::<Vec<_>>().join(", "))
    } else {
        String::new()
    }
}

fn keyword_score(file: &FileData, terms: &[String], raw_query: &str) -> (f32, String) {
    if terms.is_empty() {
        return (0.0, String::new());
    }
    let key_lower = file.key.to_ascii_lowercase();
    let caption_lower = file
        .alt_text
        .as_deref()
        .unwrap_or_default()
        .to_ascii_lowercase();
    let desc_lower = file
        .description
        .as_deref()
        .unwrap_or_default()
        .to_ascii_lowercase();
    let needle = raw_query.to_ascii_lowercase();

    let mut matched_tags = Vec::new();
    let mut name_hits = 0usize;
    let mut caption_hits = 0usize;
    let mut desc_hits = 0usize;

    for term in terms {
        if key_lower.contains(term) {
            name_hits += 1;
        }
        if file
            .tags
            .iter()
            .any(|tag| tag == term || tag.contains(term))
        {
            matched_tags.push(term.clone());
        }
        if caption_lower.contains(term) {
            caption_hits += 1;
        }
        if desc_lower.contains(term) {
            desc_hits += 1;
        }
    }
    let total_terms = terms.len() as f32;
    let mut score = 0.0_f32;
    if key_lower.contains(&needle) {
        score += 0.55;
    } else if name_hits > 0 {
        score += 0.40 * (name_hits as f32 / total_terms);
    }
    if !matched_tags.is_empty() {
        score += 0.45 * (matched_tags.len() as f32 / total_terms);
    }
    if caption_hits > 0 {
        score += 0.35 * (caption_hits as f32 / total_terms);
    }
    if desc_hits > 0 {
        score += 0.25 * (desc_hits as f32 / total_terms);
    }
    score = score.min(1.0);
    if score <= 0.0 {
        return (0.0, String::new());
    }
    let reason = if name_hits > 0 {
        let matched = terms
            .iter()
            .find(|term| key_lower.contains(term.as_str()))
            .map(String::as_str)
            .unwrap_or(raw_query);
        format!("Name matches \"{matched}\"")
    } else if caption_hits > 0 || desc_hits > 0 {
        plain_description_reason(file)
    } else if !matched_tags.is_empty() {
        format!("Tagged: {}", matched_tags.join(", "))
    } else {
        String::new()
    };
    (score, reason)
}

fn sort_hits(hits: &mut [FileSearchHit], sort: SearchSort) {
    match sort {
        SearchSort::Relevance => hits.sort_by(|left, right| {
            right
                .score
                .total_cmp(&left.score)
                .then_with(|| right.file.last_modified.cmp(&left.file.last_modified))
                .then_with(|| left.file.key.cmp(&right.file.key))
        }),
        SearchSort::Newest => hits.sort_by(|left, right| {
            right
                .file
                .last_modified
                .cmp(&left.file.last_modified)
                .then_with(|| left.file.key.cmp(&right.file.key))
        }),
        SearchSort::Oldest => hits.sort_by(|left, right| {
            left.file
                .last_modified
                .cmp(&right.file.last_modified)
                .then_with(|| left.file.key.cmp(&right.file.key))
        }),
        SearchSort::Largest => hits.sort_by(|left, right| {
            right
                .file
                .size_raw
                .cmp(&left.file.size_raw)
                .then_with(|| left.file.key.cmp(&right.file.key))
        }),
        SearchSort::Smallest => hits.sort_by(|left, right| {
            left.file
                .size_raw
                .cmp(&right.file.size_raw)
                .then_with(|| left.file.key.cmp(&right.file.key))
        }),
        SearchSort::Name => hits.sort_by(|left, right| left.file.key.cmp(&right.file.key)),
    }
}

struct FolderAccum {
    last_modified: DateTime<Utc>,
    file_count: i32,
}

fn library_listing(
    directory: &str,
    rows: Vec<UploadListing>,
    refs: &HashMap<Uuid, i64>,
) -> ListResult {
    let mut files = Vec::new();
    let mut folders: BTreeMap<String, FolderAccum> = BTreeMap::new();
    for row in rows {
        if !in_directory_tree(directory, &row.file.directory_path, &row.file.s3_key) {
            continue;
        }
        let is_marker = row.file.s3_key.ends_with('/');
        if row.file.directory_path == directory && !is_marker {
            files.push(file_data_from(&row, refs));
            continue;
        }
        let Some(name) = child_folder_name(directory, &row.file) else {
            continue;
        };
        let entry = folders.entry(name).or_insert(FolderAccum {
            last_modified: row.created_at,
            file_count: 0,
        });
        if row.created_at > entry.last_modified {
            entry.last_modified = row.created_at;
        }
        if !is_marker {
            entry.file_count = entry.file_count.saturating_add(1);
        }
    }
    files.sort_unstable_by(|left, right| {
        right
            .last_modified
            .cmp(&left.last_modified)
            .then_with(|| left.key.cmp(&right.key))
    });
    let folders = folders
        .into_iter()
        .map(|(name, accumulated)| {
            let path = if directory.is_empty() {
                format!("{name}/")
            } else {
                format!("{directory}/{name}/")
            };
            FolderData {
                is_hidden: name.starts_with('.'),
                name,
                path,
                last_modified: accumulated.last_modified,
                file_count: accumulated.file_count,
            }
        })
        .collect();
    ListResult { files, folders }
}

fn file_data_from(row: &UploadListing, refs: &HashMap<Uuid, i64>) -> FileData {
    let asset = row.file.asset();
    FileData {
        key: row.file.s3_key.clone(),
        last_modified: row.created_at,
        size: format_byte_size(row.file.byte_size),
        size_raw: row.file.byte_size,
        url: row.file.public_url.clone(),
        is_image: is_image_file(&row.file.s3_key),
        content_type: row.file.content_type.clone(),
        id: Some(row.file.id),
        blurhash: row.file.blurhash.clone(),
        width: row.file.width,
        height: row.file.height,
        web_url: asset.web_url,
        preview_url: asset.preview_url,
        alt_text: row.file.alt_text.clone(),
        description: row.file.description.clone(),
        tags: row.file.tags.clone(),
        indexed_at: row.file.indexed_at,
        enrichment_failed: row.file.indexed_at.is_none()
            && row.file.enrichment_failed_at.is_some(),
        archived_at: row.file.archived_at,
        reference_count: refs.get(&row.file.id).copied().unwrap_or(0),
    }
}

fn child_folder_name(directory: &str, file: &UploadFile) -> Option<String> {
    if file.directory_path == directory {
        if file.s3_key.ends_with('/') {
            let name = object_filename(&file.s3_key);
            if name.is_empty() { None } else { Some(name) }
        } else {
            None
        }
    } else if directory.is_empty() {
        file.directory_path
            .split('/')
            .next()
            .filter(|name| !name.is_empty())
            .map(str::to_owned)
    } else {
        let prefix = format!("{directory}/");
        let rest = file.directory_path.strip_prefix(&prefix)?;
        rest.split('/')
            .next()
            .filter(|name| !name.is_empty())
            .map(str::to_owned)
    }
}

fn format_byte_size(mut size: i64) -> String {
    const UNITS: [&str; 9] = ["B", "KiB", "MiB", "GiB", "TiB", "PiB", "EiB", "ZiB", "YiB"];
    let mut unit = 0;
    while size >= 1024 && unit < UNITS.len() - 1 {
        size /= 1024;
        unit += 1;
    }
    format!("{:.2} {}", size as f64, UNITS[unit])
}

fn is_image_file(key: &str) -> bool {
    [".jpg", ".jpeg", ".png", ".gif", ".bmp", ".webp"]
        .iter()
        .any(|extension| key.ends_with(extension))
}

fn is_raster_image(key: &str, content_type: &str) -> bool {
    is_image_file(key) || (content_type.starts_with("image/") && content_type != "image/svg+xml")
}

fn content_type_for(key: &str, declared: &str) -> String {
    if !declared.is_empty() && declared != "application/octet-stream" {
        return declared.to_owned();
    }
    let lower = key.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match lower.as_str() {
        "jpg" | "jpeg" => "image/jpeg".to_owned(),
        "png" => "image/png".to_owned(),
        "gif" => "image/gif".to_owned(),
        "webp" => "image/webp".to_owned(),
        "bmp" => "image/bmp".to_owned(),
        "svg" => "image/svg+xml".to_owned(),
        _ => {
            if declared.is_empty() {
                "application/octet-stream".to_owned()
            } else {
                declared.to_owned()
            }
        }
    }
}

pub fn public_url(prefix: &str, key: &str) -> String {
    format!(
        "{}/{}",
        prefix.trim_end_matches('/'),
        key.trim_start_matches('/')
    )
}
