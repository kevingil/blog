use std::collections::BTreeMap;
use std::sync::Arc;

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;

use crate::error::AppError;

use uuid::Uuid;

use super::{
    FileData, FolderData, ObjectEntry, ObjectListing, ProcessedImage, StoredVariant, UploadFile,
    UploadListing, UploadRepository, VariantKind,
    heif::{is_heif_upload, transcode_heif_to_jpeg, with_jpeg_extension},
    in_directory_tree, is_rendition_key, object_filename, parent_directory, process_image,
    wants_variants,
};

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
    url_prefix: Arc<str>,
    cancellation: CancellationToken,
    /// One image decode at a time. A decoded phone photo is tens of megabytes
    /// and the API runs on a 256 MB machine.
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
            url_prefix: url_prefix.into(),
            cancellation,
            image_permits: Arc::new(Semaphore::new(1)),
        }
    }

    pub fn with_uploads(mut self, uploads: Arc<dyn UploadRepository>) -> Self {
        self.uploads = Some(uploads);
        self
    }

    pub async fn list_files(&self, prefix: &str) -> Result<ListResult, AppError> {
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
        Ok(library_listing(&directory, rows))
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
        if key.is_empty() || key.ends_with('/') {
            return self.put_folder_marker(key).await;
        }
        let mut data = data;
        let mut key = key.to_owned();
        let mut content_type = content_type_for(&key, content_type);
        if is_heif_upload(&key, &content_type, &data) {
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
        let processed = if is_raster_image(&key, &content_type) {
            self.process(data.clone(), wants_variants(&key, &content_type))
                .await?
        } else {
            None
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
        let id = if key.is_empty() || key.ends_with('/') {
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
                })
                .await?;
            Some(saved.id)
        } else {
            None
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
        })
    }

    /// Decode an image once on a blocking thread and build its blurhash and
    /// renditions. Returns `None` for bytes that do not decode.
    async fn process(
        &self,
        data: Vec<u8>,
        make_variants: bool,
    ) -> Result<Option<ProcessedImage>, AppError> {
        let _permit = tokio::select! {
            biased;
            () = self.cancellation.cancelled() => return Err(AppError::internal("request cancelled")),
            permit = self.image_permits.acquire() => permit.map_err(AppError::internal)?,
        };
        // The blocking task cannot be interrupted; it is bounded by one decode
        // and its result is awaited here (or dropped on cancellation).
        let task = tokio::task::spawn_blocking(move || process_image(&data, make_variants));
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
        let processed = self
            .process(bytes, wants_variants(key, &saved_content_type))
            .await?
            .ok_or_else(|| AppError::InvalidInput("Could not read this image".to_owned()))?;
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
                    created_by: existing.and_then(|file| file.created_by),
                    web: web.clone(),
                    preview: preview.clone(),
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
        })
    }
}

struct FolderAccum {
    last_modified: DateTime<Utc>,
    file_count: i32,
}

fn library_listing(directory: &str, rows: Vec<UploadListing>) -> ListResult {
    let mut files = Vec::new();
    let mut folders: BTreeMap<String, FolderAccum> = BTreeMap::new();
    for row in rows {
        if !in_directory_tree(directory, &row.file.directory_path, &row.file.s3_key) {
            continue;
        }
        let is_marker = row.file.s3_key.ends_with('/');
        if row.file.directory_path == directory && !is_marker {
            files.push(file_data_from(&row));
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

fn file_data_from(row: &UploadListing) -> FileData {
    let asset = row.file.asset();
    FileData {
        key: row.file.s3_key.clone(),
        last_modified: row.created_at,
        size: format_byte_size(row.file.byte_size),
        size_raw: row.file.byte_size,
        url: row.file.public_url.clone(),
        is_image: is_image_file(&row.file.s3_key),
        id: Some(row.file.id),
        blurhash: row.file.blurhash.clone(),
        width: row.file.width,
        height: row.file.height,
        web_url: asset.web_url,
        preview_url: asset.preview_url,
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
