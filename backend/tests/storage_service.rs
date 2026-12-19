use std::collections::HashMap;
use std::sync::{
    Arc, Mutex, MutexGuard,
    atomic::{AtomicUsize, Ordering},
};

use async_trait::async_trait;
use blog_backend::{
    core::storage::{
        AgentSearchStep, AgenticSearchOutput, AgenticSearchPlanner, AgenticSearchSelection,
        AiMetadataUpdate, EnrichmentQueue, FileSearchQuery, ImageAnalysis, ImageEmbeddingProvider,
        ImageVisionAnalyzer, ObjectEntry, ObjectListing, ObjectStore, SearchMode,
        SemanticCandidate, StorageAgentToolbox, StorageService, UploadFile, UploadListing,
        UploadMetadataInput, UploadRepository, VariantKind,
    },
    error::AppError,
};
use chrono::{TimeZone, Utc};
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, PartialEq, Eq)]
enum Operation {
    List(String, Option<String>),
    Put(String, Vec<u8>),
    Copy(String, String),
    Delete(String),
}

#[derive(Default)]
struct ObjectStoreState {
    listing: ObjectListing,
    operations: Vec<Operation>,
    fail_copy_destination: Option<String>,
    objects: HashMap<String, Vec<u8>>,
}

#[derive(Default)]
struct MemoryObjectStore {
    state: Mutex<ObjectStoreState>,
}

impl MemoryObjectStore {
    fn state(&self) -> MutexGuard<'_, ObjectStoreState> {
        self.state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

#[async_trait]
impl ObjectStore for MemoryObjectStore {
    async fn list(&self, prefix: &str, delimiter: Option<&str>) -> Result<ObjectListing, AppError> {
        let mut state = self.state();
        state.operations.push(Operation::List(
            prefix.to_owned(),
            delimiter.map(str::to_owned),
        ));
        Ok(state.listing.clone())
    }

    async fn put(&self, key: &str, data: Vec<u8>) -> Result<(), AppError> {
        let mut state = self.state();
        state.objects.insert(key.to_owned(), data.clone());
        state.operations.push(Operation::Put(key.to_owned(), data));
        Ok(())
    }

    async fn get(&self, key: &str) -> Result<Vec<u8>, AppError> {
        self.state()
            .objects
            .get(key)
            .cloned()
            .ok_or(AppError::NotFound)
    }

    async fn delete(&self, key: &str) -> Result<(), AppError> {
        self.state()
            .operations
            .push(Operation::Delete(key.to_owned()));
        Ok(())
    }

    async fn copy(&self, source_key: &str, destination_key: &str) -> Result<(), AppError> {
        let mut state = self.state();
        state.operations.push(Operation::Copy(
            source_key.to_owned(),
            destination_key.to_owned(),
        ));
        if state.fail_copy_destination.as_deref() == Some(destination_key) {
            return Err(AppError::external("no underlying error was recorded"));
        }
        Ok(())
    }
}

fn at(seconds: i64) -> chrono::DateTime<chrono::Utc> {
    Utc.timestamp_opt(seconds, 0)
        .single()
        .unwrap_or_else(Utc::now)
}

#[tokio::test]
async fn listing_reads_upload_rows_newest_first_without_calling_the_bucket() {
    let store = Arc::new(MemoryObjectStore::default());
    let uploads = Arc::new(MemoryUploads::default());
    let service = StorageService::new(
        store.clone(),
        "https://cdn.example.test",
        CancellationToken::new(),
    )
    .with_uploads(uploads.clone());
    let entries = [
        ObjectEntry {
            key: "images/old.jpg".to_owned(),
            last_modified: at(10),
            size: 1536,
        },
        ObjectEntry {
            key: "images/new.PNG".to_owned(),
            last_modified: at(20),
            size: 1024,
        },
        ObjectEntry {
            key: "images/zebra/a.jpg".to_owned(),
            last_modified: at(30),
            size: 10,
        },
        ObjectEntry {
            key: "images/.hidden/b.jpg".to_owned(),
            last_modified: at(15),
            size: 10,
        },
        ObjectEntry {
            key: "images/alpha/".to_owned(),
            last_modified: at(5),
            size: 0,
        },
        ObjectEntry {
            key: ".variants/web/images/old.jpg".to_owned(),
            last_modified: at(40),
            size: 10,
        },
    ];
    for entry in &entries {
        let recorded = service.record_existing_object(entry).await;
        assert!(recorded.is_ok());
    }
    assert_eq!(
        service.record_existing_object(&entries[0]).await.ok(),
        Some(false)
    );
    let result = service.list_files("images/").await;
    assert!(result.is_ok());
    let Ok(result) = result else {
        return;
    };
    assert_eq!(
        result
            .files
            .iter()
            .map(|file| file.key.as_str())
            .collect::<Vec<_>>(),
        vec!["images/new.PNG", "images/old.jpg"]
    );
    assert_eq!(result.files[0].size, "1.00 KiB");
    assert_eq!(
        result.files[0].url,
        "https://cdn.example.test/images/new.PNG"
    );
    assert!(!result.files[0].is_image);
    assert!(result.files[0].id.is_some());
    assert_eq!(result.files[1].size, "1.00 KiB");
    assert!(result.files[1].is_image);
    assert_eq!(result.files[1].last_modified, at(10));
    assert_eq!(
        result
            .folders
            .iter()
            .map(|folder| folder.name.as_str())
            .collect::<Vec<_>>(),
        vec![".hidden", "alpha", "zebra"]
    );
    assert!(result.folders[0].is_hidden);
    assert_eq!(result.folders[0].path, "images/.hidden/");
    assert_eq!(result.folders[0].file_count, 1);
    assert_eq!(result.folders[1].file_count, 0);
    assert_eq!(result.folders[1].last_modified, at(5));
    assert_eq!(result.folders[2].file_count, 1);
    assert_eq!(result.folders[2].last_modified, at(30));
    assert!(store.state().operations.is_empty());
    let root = service.list_files("").await.unwrap();
    assert!(root.folders.iter().all(|folder| folder.name != ".variants"));
    assert!(
        root.files
            .iter()
            .all(|file| !file.key.starts_with(".variants/"))
    );
}

#[tokio::test]
async fn recording_an_existing_object_keeps_the_stored_row() {
    let store = Arc::new(MemoryObjectStore::default());
    let uploads = Arc::new(MemoryUploads::default());
    let service = StorageService::new(
        store.clone(),
        "https://cdn.example.test",
        CancellationToken::new(),
    )
    .with_uploads(uploads.clone());
    let id = uuid::Uuid::new_v4();
    let inserted = uploads
        .insert_if_absent(
            UploadFile {
                id,
                s3_key: "images/old.jpg".to_owned(),
                public_url: "https://cdn.example.test/images/old.jpg".to_owned(),
                filename: "old.jpg".to_owned(),
                directory_path: "images".to_owned(),
                content_type: "image/jpeg".to_owned(),
                byte_size: 50,
                width: Some(8),
                height: Some(8),
                blurhash: Some("LTPJVz|_fQ|_|_sofQsofQfQfQfQ".to_owned()),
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
            at(10),
        )
        .await;
    assert_eq!(inserted.ok(), Some(true));
    let again = service
        .record_existing_object(&ObjectEntry {
            key: "images/old.jpg".to_owned(),
            last_modified: at(99),
            size: 9999,
        })
        .await;
    assert_eq!(again.ok(), Some(false));
    let saved = uploads.find_by_id(id).await.unwrap().unwrap();
    assert_eq!(saved.byte_size, 50);
    assert_eq!(
        saved.blurhash.as_deref(),
        Some("LTPJVz|_fQ|_|_sofQsofQfQfQfQ")
    );
    assert_eq!(saved.width, Some(8));
    let listed = service.list_files("images/").await.unwrap();
    assert_eq!(listed.files.len(), 1);
    assert_eq!(listed.files[0].last_modified, at(10));
    assert_eq!(
        listed.files[0].blurhash.as_deref(),
        Some("LTPJVz|_fQ|_|_sofQsofQfQfQfQ")
    );
    assert!(store.state().operations.is_empty());
}

#[tokio::test]
async fn created_folder_is_listed_from_the_database() {
    let store = Arc::new(MemoryObjectStore::default());
    let uploads = Arc::new(MemoryUploads::default());
    let service = StorageService::new(
        store.clone(),
        "https://cdn.example.test",
        CancellationToken::new(),
    )
    .with_uploads(uploads);
    assert!(service.create_folder("drafts").await.is_ok());
    let listed = service.list_files("").await.unwrap();
    assert_eq!(
        listed
            .folders
            .iter()
            .map(|folder| folder.path.as_str())
            .collect::<Vec<_>>(),
        vec!["drafts/"]
    );
    assert!(listed.files.is_empty());
    assert!(
        store
            .state()
            .operations
            .iter()
            .all(|operation| !matches!(operation, Operation::List(_, _)))
    );
}

#[tokio::test]
async fn folder_move_is_sequential_and_preserves_partial_failure_boundary() {
    let store = Arc::new(MemoryObjectStore::default());
    {
        let mut state = store.state();
        state.listing.objects = vec![
            ObjectEntry {
                key: "old/a.txt".to_owned(),
                last_modified: Utc::now(),
                size: 1,
            },
            ObjectEntry {
                key: "old/b.txt".to_owned(),
                last_modified: Utc::now(),
                size: 1,
            },
        ];
        state.fail_copy_destination = Some("new/b.txt".to_owned());
    }
    let service = StorageService::new(
        store.clone(),
        "https://cdn.example.test",
        CancellationToken::new(),
    );
    let result = service.update_folder("old/", "new/").await;
    assert!(matches!(result, Err(AppError::External(_))));
    assert_eq!(store.state().operations, vec![
        Operation::List("old/".to_owned(), None),
        Operation::Copy("old/a.txt".to_owned(), "new/a.txt".to_owned()),
        Operation::Delete("old/a.txt".to_owned()),
        Operation::Copy("old/b.txt".to_owned(), "new/b.txt".to_owned()),
    ]);
}

#[tokio::test]
async fn folder_creation_upload_and_url_prefix_preserve_exact_keys() {
    let store = Arc::new(MemoryObjectStore::default());
    let service = StorageService::new(
        store.clone(),
        "https://cdn.example.test/",
        CancellationToken::new(),
    );
    assert!(service.create_folder("drafts").await.is_ok());
    assert!(service.create_folder("published/").await.is_ok());
    assert!(
        service
            .upload_file("drafts/post.md", b"post".to_vec())
            .await
            .is_ok()
    );
    assert_eq!(service.url_prefix(), "https://cdn.example.test/");
    assert_eq!(store.state().operations, vec![
        Operation::Put("drafts/".to_owned(), Vec::new()),
        Operation::Put("published/".to_owned(), Vec::new()),
        Operation::Put("drafts/post.md".to_owned(), b"post".to_vec()),
    ]);
}

#[tokio::test]
async fn cancellation_stops_object_store_admission() {
    let store = Arc::new(MemoryObjectStore::default());
    let cancellation = CancellationToken::new();
    cancellation.cancel();
    let service = StorageService::new(store.clone(), "", cancellation);
    assert!(matches!(
        service.delete_file("key").await,
        Err(AppError::Internal(_))
    ));
    assert!(store.state().operations.is_empty());
}

fn solid_red_png() -> Vec<u8> {
    let image = image::RgbaImage::from_pixel(8, 8, image::Rgba([220, 40, 40, 255]));
    let mut bytes = Vec::new();
    image::DynamicImage::ImageRgba8(image)
        .write_to(
            &mut std::io::Cursor::new(&mut bytes),
            image::ImageFormat::Png,
        )
        .unwrap();
    bytes
}

#[tokio::test]
async fn generate_blurhash_reads_the_stored_image() {
    let store = Arc::new(MemoryObjectStore::default());
    let png = solid_red_png();
    assert!(store.put("images/red.png", png).await.is_ok());
    let service = StorageService::new(store, "https://cdn.example.test", CancellationToken::new());
    let recorded = service.generate_blurhash("images/red.png").await.unwrap();
    assert_eq!(
        recorded.blurhash.as_deref(),
        Some("LTPJVz|_fQ|_|_sofQsofQfQfQfQ")
    );
    assert_eq!(recorded.width, Some(8));
    assert_eq!(recorded.height, Some(8));
    assert_eq!(recorded.url, "https://cdn.example.test/images/red.png");
    assert!(recorded.id.is_none());
    assert!(matches!(
        service.generate_blurhash("notes/draft.md").await,
        Err(AppError::InvalidInput(_))
    ));
    assert!(matches!(
        service.generate_blurhash("images/missing.png").await,
        Err(AppError::NotFound)
    ));
}

#[derive(Default)]
struct MemoryState {
    files: Vec<UploadFile>,
    created_at: std::collections::HashMap<String, chrono::DateTime<chrono::Utc>>,
    embeddings: std::collections::HashMap<uuid::Uuid, Vec<f32>>,
    referenced: std::collections::HashSet<uuid::Uuid>,
}

#[derive(Default)]
struct MemoryUploads {
    state: Mutex<MemoryState>,
    attached: Mutex<Vec<UploadFile>>,
}

impl MemoryUploads {
    fn state(&self) -> MutexGuard<'_, MemoryState> {
        self.state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

#[async_trait]
impl UploadRepository for MemoryUploads {
    async fn upsert(&self, file: UploadFile) -> Result<UploadFile, AppError> {
        let mut state = self.state();
        if let Some(existing) = state
            .files
            .iter_mut()
            .find(|stored| stored.s3_key == file.s3_key)
        {
            *existing = file.clone();
        } else {
            state
                .created_at
                .entry(file.s3_key.clone())
                .or_insert_with(Utc::now);
            state.files.push(file.clone());
        }
        Ok(file)
    }

    async fn find_by_id(&self, id: uuid::Uuid) -> Result<Option<UploadFile>, AppError> {
        Ok(self
            .state()
            .files
            .iter()
            .find(|file| file.id == id)
            .cloned())
    }

    async fn find_by_ids(&self, _ids: &[uuid::Uuid]) -> Result<Vec<UploadFile>, AppError> {
        Ok(Vec::new())
    }

    async fn find_by_keys(&self, keys: &[String]) -> Result<Vec<UploadFile>, AppError> {
        Ok(self
            .state()
            .files
            .iter()
            .filter(|file| keys.iter().any(|key| key == &file.s3_key))
            .cloned()
            .collect())
    }

    async fn list_tree(&self, _directory: &str) -> Result<Vec<UploadListing>, AppError> {
        let state = self.state();
        Ok(state
            .files
            .iter()
            .map(|file| UploadListing {
                created_at: state
                    .created_at
                    .get(&file.s3_key)
                    .copied()
                    .unwrap_or_else(Utc::now),
                file: file.clone(),
            })
            .collect())
    }

    async fn insert_if_absent(
        &self,
        file: UploadFile,
        created_at: chrono::DateTime<chrono::Utc>,
    ) -> Result<bool, AppError> {
        let mut state = self.state();
        if state
            .files
            .iter()
            .any(|stored| stored.s3_key == file.s3_key)
        {
            return Ok(false);
        }
        state.created_at.insert(file.s3_key.clone(), created_at);
        state.files.push(file);
        Ok(true)
    }

    async fn find_by_public_url(&self, _url: &str) -> Result<Option<UploadFile>, AppError> {
        Ok(None)
    }

    async fn find_by_public_urls(&self, _urls: &[String]) -> Result<Vec<UploadFile>, AppError> {
        Ok(Vec::new())
    }

    async fn delete_by_key(&self, key: &str) -> Result<(), AppError> {
        let mut state = self.state();
        state.files.retain(|file| file.s3_key != key);
        Ok(())
    }

    async fn is_referenced(&self, id: uuid::Uuid) -> Result<bool, AppError> {
        Ok(self.state().referenced.contains(&id))
    }

    async fn update_ai_metadata(
        &self,
        id: uuid::Uuid,
        update: AiMetadataUpdate,
    ) -> Result<Option<UploadFile>, AppError> {
        let mut state = self.state();
        let Some(file) = state.files.iter_mut().find(|file| file.id == id) else {
            return Ok(None);
        };
        file.alt_text = update.caption;
        file.description = update.description;
        file.tags = update.tags;
        file.indexed_at = update.indexed_at;
        if let Some(edited) = update.alt_text_edited {
            file.alt_text_edited = edited;
        }
        if let Some(edited) = update.description_edited {
            file.description_edited = edited;
        }
        if let Some(edited) = update.tags_edited {
            file.tags_edited = edited;
        }
        let updated = file.clone();
        if let Some(embedding) = update.embedding {
            state.embeddings.insert(id, embedding);
        }
        Ok(Some(updated))
    }

    async fn set_archived(
        &self,
        keys: &[String],
        archived: bool,
    ) -> Result<Vec<String>, AppError> {
        let mut state = self.state();
        let mut updated = Vec::new();
        for file in &mut state.files {
            if keys.iter().any(|key| key == &file.s3_key) {
                file.archived_at = archived.then_some(Utc::now());
                updated.push(file.s3_key.clone());
            }
        }
        Ok(updated)
    }

    async fn search_by_embedding(
        &self,
        _directory: &str,
        embedding: &[f32],
        limit: usize,
    ) -> Result<Vec<SemanticCandidate>, AppError> {
        let state = self.state();
        let mut out = Vec::new();
        for file in &state.files {
            let Some(stored) = state.embeddings.get(&file.id) else {
                continue;
            };
            let dot: f32 = stored.iter().zip(embedding).map(|(a, b)| a * b).sum();
            let norm_a = stored.iter().map(|v| v * v).sum::<f32>().sqrt();
            let norm_b = embedding.iter().map(|v| v * v).sum::<f32>().sqrt();
            let sim = if norm_a > 0.0 && norm_b > 0.0 {
                (dot / (norm_a * norm_b)).clamp(0.0, 1.0)
            } else {
                0.0
            };
            out.push(SemanticCandidate {
                listing: UploadListing {
                    created_at: state
                        .created_at
                        .get(&file.s3_key)
                        .copied()
                        .unwrap_or_else(Utc::now),
                    file: file.clone(),
                },
                similarity: sim,
            });
        }
        out.sort_by(|a, b| b.similarity.total_cmp(&a.similarity));
        out.truncate(limit);
        Ok(out)
    }

    async fn rename_prefix(
        &self,
        _old_prefix: &str,
        _new_prefix: &str,
        _url_prefix: &str,
    ) -> Result<(), AppError> {
        Ok(())
    }

    async fn replace_body_refs(
        &self,
        _owner_kind: &str,
        _owner_id: uuid::Uuid,
        _upload_ids: &[uuid::Uuid],
    ) -> Result<(), AppError> {
        Ok(())
    }

    async fn attach_unlinked_images(&self, file: &UploadFile) -> Result<(), AppError> {
        self.attached
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .push(file.clone());
        Ok(())
    }
}

#[tokio::test]
async fn generate_blurhash_saves_the_hash_on_the_upload() {
    let store = Arc::new(MemoryObjectStore::default());
    let png = solid_red_png();
    assert!(store.put("images/red.png", png).await.is_ok());
    let uploads = Arc::new(MemoryUploads::default());
    let owner = uuid::Uuid::new_v4();
    uploads.state().files.push(UploadFile {
        id: owner,
        s3_key: "images/red.png".to_owned(),
        public_url: "https://cdn.example.test/images/red.png".to_owned(),
        filename: "red.png".to_owned(),
        directory_path: "images".to_owned(),
        content_type: "image/png".to_owned(),
        byte_size: 12,
        width: None,
        height: None,
        blurhash: None,
        created_by: Some(owner),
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
    });
    let service = StorageService::new(store, "https://cdn.example.test", CancellationToken::new())
        .with_uploads(uploads.clone());
    let recorded = service.generate_blurhash_for_id(owner).await.unwrap();
    assert_eq!(recorded.id, Some(owner));
    assert_eq!(
        recorded.blurhash.as_deref(),
        Some("LTPJVz|_fQ|_|_sofQsofQfQfQfQ")
    );
    let saved = uploads.find_by_id(owner).await.unwrap().unwrap();
    assert_eq!(
        saved.blurhash.as_deref(),
        Some("LTPJVz|_fQ|_|_sofQsofQfQfQfQ")
    );
    assert_eq!(saved.created_by, Some(owner));
    assert_eq!(saved.byte_size, 12);
    let attached = uploads
        .attached
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    assert_eq!(attached.len(), 1);
    assert_eq!(attached[0].id, owner);
    assert_eq!(
        attached[0].blurhash.as_deref(),
        Some("LTPJVz|_fQ|_|_sofQsofQfQfQfQ")
    );
}

#[tokio::test]
async fn heic_upload_is_stored_as_jpeg() {
    let store = Arc::new(MemoryObjectStore::default());
    let service = StorageService::new(
        store.clone(),
        "https://cdn.example.test",
        CancellationToken::new(),
    );
    let png = solid_red_png();
    let kept = service
        .put_recorded("images/red.png", "image/png", png, None)
        .await
        .unwrap();
    assert_eq!(kept.key, "images/red.png");
    assert_eq!(kept.content_type, "image/png");
    assert_eq!(kept.width, Some(8));

    let heic = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/fixtures/solid-red.heic"
    ))
    .unwrap();
    let recorded = service
        .put_recorded(
            "articles/1791098747690-IMG_8021.HEIC",
            "image/heic",
            heic,
            None,
        )
        .await
        .unwrap();
    assert_eq!(recorded.key, "articles/1791098747690-IMG_8021.jpg");
    assert_eq!(recorded.content_type, "image/jpeg");
    assert_eq!(recorded.width, Some(8));
    assert_eq!(recorded.height, Some(8));
    assert!(recorded.blurhash.is_some());
    assert!(
        recorded
            .url
            .ends_with("/articles/1791098747690-IMG_8021.jpg")
    );
    let stored = store
        .state()
        .objects
        .get("articles/1791098747690-IMG_8021.jpg")
        .cloned()
        .unwrap();
    assert!(stored.starts_with(&[0xFF, 0xD8, 0xFF]));

    let rejected = service
        .put_recorded(
            "articles/bad.heic",
            "image/heic",
            b"not a heic image".to_vec(),
            None,
        )
        .await;
    assert!(matches!(rejected, Err(AppError::InvalidInput(_))));
}

fn noisy_png(width: u32, height: u32) -> Vec<u8> {
    let mut seed: u32 = 0x1234_5678;
    let image = image::RgbImage::from_fn(width, height, |_, _| {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        let [r, g, b, _] = seed.to_le_bytes();
        image::Rgb([r, g, b])
    });
    let mut bytes = Vec::new();
    image::DynamicImage::ImageRgb8(image)
        .write_to(
            &mut std::io::Cursor::new(&mut bytes),
            image::ImageFormat::Png,
        )
        .unwrap();
    bytes
}

#[tokio::test]
async fn large_upload_records_web_and_preview_renditions_and_delete_removes_them() {
    let store = Arc::new(MemoryObjectStore::default());
    let uploads = Arc::new(MemoryUploads::default());
    let service = StorageService::new(
        store.clone(),
        "https://kevingil.com/media",
        CancellationToken::new(),
    )
    .with_uploads(uploads.clone());

    let recorded = service
        .put_recorded("blog/cover.png", "image/png", noisy_png(2000, 1000), None)
        .await
        .unwrap();

    let web = recorded.web.clone().expect("web rendition");
    let preview = recorded.preview.clone().expect("preview rendition");
    assert_eq!(web.key, ".variants/web/blog/cover.png");
    assert_eq!((web.width, web.height), (1600, 800));
    assert_eq!(web.content_type, "image/jpeg");
    assert_eq!(preview.key, ".variants/preview/blog/cover.png");
    assert_eq!((preview.width, preview.height), (480, 240));
    assert_eq!(
        recorded.variant_url(VariantKind::Web).as_deref(),
        Some("https://kevingil.com/media/.variants/web/blog/cover.png")
    );
    {
        let state = store.state();
        assert!(state.objects.contains_key("blog/cover.png"));
        assert!(state.objects.contains_key(".variants/web/blog/cover.png"));
        assert!(
            state
                .objects
                .contains_key(".variants/preview/blog/cover.png")
        );
    }

    let saved = uploads.state().files[0].clone();
    let asset = saved.asset();
    assert_eq!(asset.url, "https://kevingil.com/media/blog/cover.png");
    assert_eq!(
        asset.preview_url.as_deref(),
        Some("https://kevingil.com/media/.variants/preview/blog/cover.png")
    );
    assert_eq!(asset.blurhash, recorded.blurhash);

    service.delete_file("blog/cover.png").await.unwrap();
    let deleted: Vec<String> = store
        .state()
        .operations
        .iter()
        .filter_map(|operation| match operation {
            Operation::Delete(key) => Some(key.clone()),
            _ => None,
        })
        .collect();
    assert_eq!(deleted, vec![
        "blog/cover.png".to_owned(),
        ".variants/web/blog/cover.png".to_owned(),
        ".variants/preview/blog/cover.png".to_owned(),
    ]);
}

#[tokio::test]
async fn small_upload_keeps_only_the_original_and_preview_falls_back() {
    let store = Arc::new(MemoryObjectStore::default());
    let uploads = Arc::new(MemoryUploads::default());
    let service = StorageService::new(
        store.clone(),
        "https://kevingil.com/media",
        CancellationToken::new(),
    )
    .with_uploads(uploads.clone());
    let recorded = service
        .put_recorded("about/me.png", "image/png", solid_red_png(), None)
        .await
        .unwrap();
    assert!(recorded.web.is_none() && recorded.preview.is_none());
    let asset = uploads.state().files[0].asset();
    assert_eq!(asset.web_url, None);
    assert_eq!(asset.preview_url, None);
}

struct StubVision;

#[async_trait]
impl ImageVisionAnalyzer for StubVision {
    async fn analyze_image(
        &self,
        _bytes: &[u8],
        _content_type: &str,
        filename: &str,
        _directory: &str,
    ) -> Result<ImageAnalysis, AppError> {
        if filename.contains("sunset") {
            Ok(ImageAnalysis {
                caption: "Golden sunset over ocean cliffs".to_owned(),
                description: "Warm amber sunlight over Pacific waves.".to_owned(),
                tags: vec!["sunset".to_owned(), "ocean".to_owned(), "warm".to_owned()],
            })
        } else {
            Ok(ImageAnalysis {
                caption: "Snowy mountain ridge".to_owned(),
                description: "Crisp alpine peaks covered in snow.".to_owned(),
                tags: vec!["mountain".to_owned(), "snow".to_owned()],
            })
        }
    }
}

struct StubEmbeddings;

#[async_trait]
impl ImageEmbeddingProvider for StubEmbeddings {
    async fn generate_embedding(&self, text: &str) -> Result<Vec<f32>, AppError> {
        let lower = text.to_ascii_lowercase();
        let sunset_score = if lower.contains("sunset") || lower.contains("ocean") || lower.contains("warm") {
            1.0
        } else {
            0.0
        };
        let mountain_score = if lower.contains("mountain") || lower.contains("snow") || lower.contains("alpine") {
            1.0
        } else {
            0.0
        };
        Ok(vec![sunset_score, mountain_score, 0.1])
    }
}

struct StubAgentPlanner;

#[async_trait]
impl AgenticSearchPlanner for StubAgentPlanner {
    async fn search(
        &self,
        query: &str,
        prefix: Option<&str>,
        toolbox: Arc<dyn StorageAgentToolbox>,
        _cancellation: CancellationToken,
    ) -> Result<AgenticSearchOutput, AppError> {
        let _overview = toolbox.library_overview(prefix).await?;
        let hits = toolbox.semantic_search(query, prefix, 5).await?;
        let selections = hits
            .iter()
            .map(|hit| AgenticSearchSelection {
                key: hit.file.key.clone(),
                reason: "Matched by agent semantic lookup".to_owned(),
            })
            .collect();
        Ok(AgenticSearchOutput {
            answer: format!("Found {} match(es) for {query}.", hits.len()),
            selections,
            steps: vec![
                AgentSearchStep {
                    tool: "library_overview".to_owned(),
                    summary: "Checked library folders and stats".to_owned(),
                    result_count: 2,
                },
                AgentSearchStep {
                    tool: "semantic_search_images".to_owned(),
                    summary: format!("Semantic search for \"{query}\""),
                    result_count: hits.len(),
                },
            ],
        })
    }
}

#[tokio::test]
async fn upload_auto_indexes_and_supports_semantic_agentic_search_and_batch_delete() {
    let store = Arc::new(MemoryObjectStore::default());
    let uploads = Arc::new(MemoryUploads::default());
    let service = StorageService::new(
        store.clone(),
        "https://kevingil.com/media",
        CancellationToken::new(),
    )
    .with_uploads(uploads.clone())
    .with_vision_analyzer(Arc::new(StubVision))
    .with_embedding_provider(Arc::new(StubEmbeddings))
    .with_agentic_search_planner(Arc::new(StubAgentPlanner));

    let sunset = service
        .put_recorded("photos/coast-sunset.png", "image/png", solid_red_png(), None)
        .await
        .unwrap();
    let mountain = service
        .put_recorded("photos/alpine-peak.png", "image/png", solid_red_png(), None)
        .await
        .unwrap();

    // Enrich asynchronously (mirrors what the background EnrichmentWorker runs).
    service.enrich_upload_by_id(sunset.id.unwrap()).await.unwrap();
    service.enrich_upload_by_id(mountain.id.unwrap()).await.unwrap();

    // Mark sunset as referenced so batch delete keeps it and deletes the unused mountain image.
    uploads.state().referenced.insert(sunset.id.unwrap());

    let stats = service.get_stats(None).await.unwrap();
    assert_eq!(stats.total_files, 2);
    assert_eq!(stats.total_images, 2);
    assert_eq!(stats.indexed_images, 2);
    assert_eq!(stats.unindexed_images, 0);
    assert_eq!(stats.unused_files, 1);

    let semantic = service
        .search_files(FileSearchQuery {
            query: "warm ocean evening".to_owned(),
            mode: SearchMode::Semantic,
            limit: 10,
            ..FileSearchQuery::default()
        })
        .await
        .unwrap();
    assert_eq!(semantic.hits.len(), 1);
    assert_eq!(semantic.hits[0].file.key, "photos/coast-sunset.png");

    // User edits win and are never overwritten by later re-enrichment!
    let updated = service
        .update_file_metadata(
            mountain.id,
            None,
            Some("Updated alpine caption".to_owned()),
            Some("Snowy summit at dawn".to_owned()),
            vec!["#Alpine".to_owned(), "Winter Peak".to_owned()],
        )
        .await
        .unwrap();
    assert_eq!(updated.alt_text.as_deref(), Some("Updated alpine caption"));
    assert_eq!(updated.tags, vec!["alpine", "winter-peak"]);

    let re_enriched = service.enrich_upload_by_id(mountain.id.unwrap()).await.unwrap();
    assert_eq!(re_enriched.alt_text.as_deref(), Some("Updated alpine caption"));
    assert_eq!(re_enriched.description.as_deref(), Some("Snowy summit at dawn"));
    assert_eq!(re_enriched.tags, vec!["alpine", "winter-peak"]);

    // Archiving hides a file from default browse/search without deleting it.
    let archived = service
        .set_archived(&["photos/alpine-peak.png".to_owned()], true)
        .await
        .unwrap();
    assert_eq!(archived.updated, vec!["photos/alpine-peak.png"]);
    let default_list = service.list_files("photos/").await.unwrap();
    assert_eq!(default_list.files.len(), 1);
    assert_eq!(default_list.files[0].key, "photos/coast-sunset.png");
    let archived_search = service
        .search_files(FileSearchQuery {
            archived: Some(true),
            limit: 10,
            ..FileSearchQuery::default()
        })
        .await
        .unwrap();
    assert_eq!(archived_search.hits.len(), 1);
    assert_eq!(archived_search.hits[0].file.key, "photos/alpine-peak.png");
    service
        .set_archived(&["photos/alpine-peak.png".to_owned()], false)
        .await
        .unwrap();

    let deleted = service
        .batch_delete_files(&[
            "photos/coast-sunset.png".to_owned(),
            "photos/alpine-peak.png".to_owned(),
        ])
        .await
        .unwrap();
    assert_eq!(deleted.deleted, vec!["photos/alpine-peak.png"]);
    assert_eq!(deleted.failed.len(), 1);
    assert_eq!(deleted.failed[0].key, "photos/coast-sunset.png");
}

struct CountingVision {
    calls: Arc<AtomicUsize>,
}

#[async_trait]
impl ImageVisionAnalyzer for CountingVision {
    async fn analyze_image(
        &self,
        bytes: &[u8],
        content_type: &str,
        filename: &str,
        directory: &str,
    ) -> Result<ImageAnalysis, AppError> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        StubVision
            .analyze_image(bytes, content_type, filename, directory)
            .await
    }
}

#[tokio::test]
async fn mcp_upload_prefill_skips_vision_and_classify_flag_triggers_classifier() {
    let store = Arc::new(MemoryObjectStore::default());
    let uploads = Arc::new(MemoryUploads::default());
    let vision_calls = Arc::new(AtomicUsize::new(0));
    let (queue, mut rx) = EnrichmentQueue::channel();
    let service = StorageService::new(
        store.clone(),
        "https://kevingil.com/media",
        CancellationToken::new(),
    )
    .with_uploads(uploads.clone())
    .with_enrichment_queue(queue)
    .with_vision_analyzer(Arc::new(CountingVision {
        calls: vision_calls.clone(),
    }))
    .with_embedding_provider(Arc::new(StubEmbeddings));

    // 1. Visual agent prefills alt_text, description, and tags -> stores immediately,
    //    queues embed-only work, and never invokes the vision classifier.
    let prefilled = service
        .put_recorded_with_metadata(
            "photos/agent-prefilled.png",
            "image/png",
            solid_red_png(),
            None,
            UploadMetadataInput {
                alt_text: Some("Warm coastal cliff sunset".to_owned()),
                description: Some("Golden sunset waves crashing below coastal cliffs.".to_owned()),
                tags: vec!["Sunset".to_owned(), "Ocean".to_owned(), "Warm".to_owned()],
                classify: false,
            },
        )
        .await
        .unwrap();
    assert_eq!(
        prefilled.alt_text.as_deref(),
        Some("Warm coastal cliff sunset")
    );
    assert_eq!(prefilled.tags, vec!["sunset", "ocean", "warm"]);

    let job = rx.try_recv().expect("embed-only job queued");
    assert_eq!(job.upload_id, prefilled.id.unwrap());
    assert!(!job.run_vision);
    let embedded = service
        .enrich_upload_by_id_with_mode(job.upload_id, job.run_vision)
        .await
        .unwrap();
    assert_eq!(vision_calls.load(Ordering::SeqCst), 0);
    assert!(embedded.indexed_at.is_some());
    assert_eq!(
        embedded.alt_text.as_deref(),
        Some("Warm coastal cliff sunset")
    );

    // 2. Non-visual agent passes classify=true -> triggers our vision classifier.
    let classified = service
        .put_recorded_with_metadata(
            "photos/non-visual-mountain.png",
            "image/png",
            solid_red_png(),
            None,
            UploadMetadataInput {
                classify: true,
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(classified.alt_text, None);
    let job = rx.try_recv().expect("vision+embed job queued");
    assert_eq!(job.upload_id, classified.id.unwrap());
    assert!(job.run_vision);
    let enriched = service
        .enrich_upload_by_id_with_mode(job.upload_id, job.run_vision)
        .await
        .unwrap();
    assert_eq!(vision_calls.load(Ordering::SeqCst), 1);
    assert_eq!(enriched.alt_text.as_deref(), Some("Snowy mountain ridge"));
    assert_eq!(enriched.tags, vec!["mountain", "snow"]);

    // 3. Partial prefill + classify=true -> keeps prefilled alt_text and fills missing slots.
    let partial = service
        .put_recorded_with_metadata(
            "photos/partial-sunset.png",
            "image/png",
            solid_red_png(),
            None,
            UploadMetadataInput {
                alt_text: Some("Agent custom alt text".to_owned()),
                description: None,
                tags: Vec::new(),
                classify: true,
            },
        )
        .await
        .unwrap();
    assert_eq!(partial.alt_text.as_deref(), Some("Agent custom alt text"));
    let job = rx.try_recv().expect("partial vision job queued");
    assert_eq!(job.upload_id, partial.id.unwrap());
    assert!(job.run_vision);
    let enriched_partial = service
        .enrich_upload_by_id_with_mode(job.upload_id, job.run_vision)
        .await
        .unwrap();
    assert_eq!(vision_calls.load(Ordering::SeqCst), 2);
    assert_eq!(
        enriched_partial.alt_text.as_deref(),
        Some("Agent custom alt text")
    );
    assert!(enriched_partial.description.is_some());
    assert!(!enriched_partial.tags.is_empty());

    // 4. Omitting both metadata and classify=false -> does not run vision.
    let _bare = service
        .put_recorded_with_metadata(
            "photos/bare.png",
            "image/png",
            solid_red_png(),
            None,
            UploadMetadataInput::default(),
        )
        .await
        .unwrap();
    assert!(rx.try_recv().is_err());
    assert_eq!(vision_calls.load(Ordering::SeqCst), 2);

    // Semantic search finds the prefilled image immediately via its background embedding.
    let semantic = service
        .search_files(FileSearchQuery {
            query: "warm ocean evening".to_owned(),
            mode: SearchMode::Semantic,
            limit: 10,
            ..FileSearchQuery::default()
        })
        .await
        .unwrap();
    assert!(
        semantic
            .hits
            .iter()
            .any(|hit| hit.file.key == "photos/agent-prefilled.png")
    );
}
