use async_trait::async_trait;
use chrono::Utc;
use diesel::{
    BoolExpressionMethods, ExpressionMethods, OptionalExtension, QueryDsl, SelectableHelper,
    TextExpressionMethods,
};
use diesel_async::RunQueryDsl;
use pgvector::{Vector, VectorExpressionMethods};
use std::collections::HashMap;
use uuid::Uuid;

use crate::{
    core::storage::{
        AiMetadataUpdate, FileUsageRef, ImageAsset, SemanticCandidate, StoredVariant, UploadFile,
        UploadListing, UploadRepository, VARIANTS_PREFIX, VariantKind, object_filename,
        parent_directory, public_url, unlinked_image_like_patterns, urls_match_upload,
    },
    database::{
        models::upload::{
            NewUploadFileMetadataRow, NewUploadFileRow, UploadFileMetadataRow,
            UploadFileMetadataWithEmbeddingRow, UploadFileRow,
        },
        pool::PgPool,
    },
    error::AppError,
    schema::{
        account, article, article_version, organization, page, project, upload_file_metadata,
        upload_file_refs, upload_files,
    },
};

#[derive(Clone)]
pub struct DieselUploadRepository {
    pool: PgPool,
}

impl DieselUploadRepository {
    pub const fn new(pool: PgPool) -> Self {
        Self { pool }
    }

    async fn connection(
        &self,
    ) -> Result<
        diesel_async::pooled_connection::deadpool::Object<diesel_async::AsyncPgConnection>,
        AppError,
    > {
        self.pool.get().await.map_err(AppError::database)
    }
}

#[async_trait]
impl UploadRepository for DieselUploadRepository {
    async fn upsert(&self, file: UploadFile) -> Result<UploadFile, AppError> {
        let mut connection = self.connection().await?;
        // Only raster images go through the rendition pipeline; for them the
        // timestamp records that it ran, even when no rendition was worth keeping.
        let generated_at = file.blurhash.as_ref().map(|_| Utc::now());
        let row = diesel::insert_into(upload_files::table)
            .values(NewUploadFileRow {
                id: file.id,
                s3_key: file.s3_key.clone(),
                public_url: file.public_url.clone(),
                filename: file.filename.clone(),
                directory_path: file.directory_path.clone(),
                content_type: file.content_type.clone(),
                byte_size: file.byte_size,
                width: file.width,
                height: file.height,
                blurhash: file.blurhash.clone(),
                created_by: file.created_by,
                web_key: file.web.as_ref().map(|v| v.key.clone()),
                web_content_type: file.web.as_ref().map(|v| v.content_type.clone()),
                web_byte_size: file.web.as_ref().map(|v| v.byte_size),
                web_width: file.web.as_ref().map(|v| v.width),
                web_height: file.web.as_ref().map(|v| v.height),
                preview_key: file.preview.as_ref().map(|v| v.key.clone()),
                preview_content_type: file.preview.as_ref().map(|v| v.content_type.clone()),
                preview_byte_size: file.preview.as_ref().map(|v| v.byte_size),
                preview_width: file.preview.as_ref().map(|v| v.width),
                preview_height: file.preview.as_ref().map(|v| v.height),
                variants_generated_at: generated_at,
            })
            .on_conflict(upload_files::s3_key)
            .do_update()
            .set((
                upload_files::public_url.eq(&file.public_url),
                upload_files::filename.eq(&file.filename),
                upload_files::directory_path.eq(&file.directory_path),
                upload_files::content_type.eq(&file.content_type),
                upload_files::byte_size.eq(file.byte_size),
                upload_files::width.eq(file.width),
                upload_files::height.eq(file.height),
                upload_files::blurhash.eq(&file.blurhash),
                upload_files::updated_at.eq(Utc::now()),
                (
                    upload_files::web_key.eq(file.web.as_ref().map(|v| v.key.clone())),
                    upload_files::web_content_type
                        .eq(file.web.as_ref().map(|v| v.content_type.clone())),
                    upload_files::web_byte_size.eq(file.web.as_ref().map(|v| v.byte_size)),
                    upload_files::web_width.eq(file.web.as_ref().map(|v| v.width)),
                    upload_files::web_height.eq(file.web.as_ref().map(|v| v.height)),
                    upload_files::preview_key.eq(file.preview.as_ref().map(|v| v.key.clone())),
                    upload_files::preview_content_type
                        .eq(file.preview.as_ref().map(|v| v.content_type.clone())),
                    upload_files::preview_byte_size.eq(file.preview.as_ref().map(|v| v.byte_size)),
                    upload_files::preview_width.eq(file.preview.as_ref().map(|v| v.width)),
                    upload_files::preview_height.eq(file.preview.as_ref().map(|v| v.height)),
                    upload_files::variants_generated_at.eq(generated_at),
                ),
            ))
            .returning(UploadFileRow::as_returning())
            .get_result::<UploadFileRow>(&mut connection)
            .await
            .map_err(AppError::database)?;

        let has_metadata_values = file.alt_text.is_some()
            || file.description.is_some()
            || !file.tags.is_empty()
            || file.indexed_at.is_some()
            || file.alt_text_edited
            || file.description_edited
            || file.tags_edited
            || file.enrichment_attempts > 0
            || file.enrichment_failed_at.is_some();

        let existing_meta = upload_file_metadata::table
            .find(row.id)
            .select(UploadFileMetadataRow::as_select())
            .first::<UploadFileMetadataRow>(&mut connection)
            .await
            .optional()
            .map_err(AppError::database)?;

        let meta = if has_metadata_values || existing_meta.is_some() {
            let saved_meta = diesel::insert_into(upload_file_metadata::table)
                .values(NewUploadFileMetadataRow {
                    upload_file_id: row.id,
                    alt_text: file.alt_text.clone(),
                    description: file.description.clone(),
                    tags: file.tags.clone(),
                    indexed_at: file.indexed_at,
                    embedding: None,
                    alt_text_edited: file.alt_text_edited,
                    description_edited: file.description_edited,
                    tags_edited: file.tags_edited,
                    enrichment_attempts: file.enrichment_attempts,
                    enrichment_failed_at: file.enrichment_failed_at,
                })
                .on_conflict(upload_file_metadata::upload_file_id)
                .do_update()
                .set((
                    upload_file_metadata::alt_text.eq(&file.alt_text),
                    upload_file_metadata::description.eq(&file.description),
                    upload_file_metadata::tags.eq(&file.tags),
                ))
                .returning(UploadFileMetadataRow::as_returning())
                .get_result::<UploadFileMetadataRow>(&mut connection)
                .await
                .map_err(AppError::database)?;
            Some(saved_meta)
        } else {
            None
        };
        Ok(upload_file_from(row, meta))
    }

    async fn find_by_id(&self, id: Uuid) -> Result<Option<UploadFile>, AppError> {
        let mut connection = self.connection().await?;
        upload_files::table
            .find(id)
            .left_join(upload_file_metadata::table)
            .select((
                UploadFileRow::as_select(),
                Option::<UploadFileMetadataRow>::as_select(),
            ))
            .first::<(UploadFileRow, Option<UploadFileMetadataRow>)>(&mut connection)
            .await
            .optional()
            .map_err(AppError::database)
            .map(|pair| pair.map(|(row, meta)| upload_file_from(row, meta)))
    }

    async fn find_by_ids(&self, ids: &[Uuid]) -> Result<Vec<UploadFile>, AppError> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        let mut connection = self.connection().await?;
        upload_files::table
            .filter(upload_files::id.eq_any(ids))
            .left_join(upload_file_metadata::table)
            .select((
                UploadFileRow::as_select(),
                Option::<UploadFileMetadataRow>::as_select(),
            ))
            .load::<(UploadFileRow, Option<UploadFileMetadataRow>)>(&mut connection)
            .await
            .map_err(AppError::database)
            .map(|rows| {
                rows.into_iter()
                    .map(|(row, meta)| upload_file_from(row, meta))
                    .collect()
            })
    }

    async fn find_by_keys(&self, keys: &[String]) -> Result<Vec<UploadFile>, AppError> {
        if keys.is_empty() {
            return Ok(Vec::new());
        }
        let mut connection = self.connection().await?;
        upload_files::table
            .filter(upload_files::s3_key.eq_any(keys))
            .left_join(upload_file_metadata::table)
            .select((
                UploadFileRow::as_select(),
                Option::<UploadFileMetadataRow>::as_select(),
            ))
            .load::<(UploadFileRow, Option<UploadFileMetadataRow>)>(&mut connection)
            .await
            .map_err(AppError::database)
            .map(|rows| {
                rows.into_iter()
                    .map(|(row, meta)| upload_file_from(row, meta))
                    .collect()
            })
    }

    async fn list_tree(&self, directory: &str) -> Result<Vec<UploadListing>, AppError> {
        let directory = directory.trim().trim_matches('/');
        let mut connection = self.connection().await?;
        let mut query = upload_files::table
            .left_join(upload_file_metadata::table)
            .filter(upload_files::s3_key.not_like(format!("{VARIANTS_PREFIX}%")))
            .into_boxed();
        if !directory.is_empty() {
            query = query.filter(
                upload_files::directory_path
                    .eq(directory)
                    .or(upload_files::directory_path.like(like_child_pattern(directory))),
            );
        }
        query
            .order(upload_files::created_at.desc())
            .select((
                UploadFileRow::as_select(),
                Option::<UploadFileMetadataRow>::as_select(),
            ))
            .load::<(UploadFileRow, Option<UploadFileMetadataRow>)>(&mut connection)
            .await
            .map_err(AppError::database)
            .map(|rows| {
                rows.into_iter()
                    .map(|(row, meta)| listing_from(row, meta))
                    .collect()
            })
    }

    async fn insert_if_absent(
        &self,
        file: UploadFile,
        created_at: chrono::DateTime<chrono::Utc>,
    ) -> Result<bool, AppError> {
        let mut connection = self.connection().await?;
        let inserted = diesel::insert_into(upload_files::table)
            .values((
                upload_files::id.eq(file.id),
                upload_files::s3_key.eq(&file.s3_key),
                upload_files::public_url.eq(&file.public_url),
                upload_files::filename.eq(&file.filename),
                upload_files::directory_path.eq(&file.directory_path),
                upload_files::content_type.eq(&file.content_type),
                upload_files::byte_size.eq(file.byte_size),
                upload_files::width.eq(file.width),
                upload_files::height.eq(file.height),
                upload_files::blurhash.eq(&file.blurhash),
                upload_files::created_by.eq(file.created_by),
                upload_files::created_at.eq(created_at),
                upload_files::updated_at.eq(created_at),
            ))
            .on_conflict(upload_files::s3_key)
            .do_nothing()
            .execute(&mut connection)
            .await
            .map_err(AppError::database)?;
        Ok(inserted == 1)
    }

    async fn find_by_public_url(&self, url: &str) -> Result<Option<UploadFile>, AppError> {
        let mut connection = self.connection().await?;
        upload_files::table
            .filter(upload_files::public_url.eq(url))
            .left_join(upload_file_metadata::table)
            .select((
                UploadFileRow::as_select(),
                Option::<UploadFileMetadataRow>::as_select(),
            ))
            .first::<(UploadFileRow, Option<UploadFileMetadataRow>)>(&mut connection)
            .await
            .optional()
            .map_err(AppError::database)
            .map(|pair| pair.map(|(row, meta)| upload_file_from(row, meta)))
    }

    async fn find_by_public_urls(&self, urls: &[String]) -> Result<Vec<UploadFile>, AppError> {
        if urls.is_empty() {
            return Ok(Vec::new());
        }
        let mut connection = self.connection().await?;
        upload_files::table
            .filter(upload_files::public_url.eq_any(urls))
            .left_join(upload_file_metadata::table)
            .select((
                UploadFileRow::as_select(),
                Option::<UploadFileMetadataRow>::as_select(),
            ))
            .load::<(UploadFileRow, Option<UploadFileMetadataRow>)>(&mut connection)
            .await
            .map_err(AppError::database)
            .map(|rows| {
                rows.into_iter()
                    .map(|(row, meta)| upload_file_from(row, meta))
                    .collect()
            })
    }

    async fn delete_by_key(&self, key: &str) -> Result<(), AppError> {
        let mut connection = self.connection().await?;
        diesel::delete(upload_files::table.filter(upload_files::s3_key.eq(key)))
            .execute(&mut connection)
            .await
            .map(|_| ())
            .map_err(AppError::database)
    }

    async fn is_referenced(&self, id: Uuid) -> Result<bool, AppError> {
        let mut connection = self.connection().await?;
        let article_hit = article::table
            .filter(
                article::draft_upload_file_id
                    .eq(id)
                    .or(article::published_upload_file_id.eq(id)),
            )
            .select(article::id)
            .first::<Uuid>(&mut connection)
            .await
            .optional()
            .map_err(AppError::database)?;
        if article_hit.is_some() {
            return Ok(true);
        }
        let version_hit = article_version::table
            .filter(article_version::upload_file_id.eq(id))
            .select(article_version::id)
            .first::<Uuid>(&mut connection)
            .await
            .optional()
            .map_err(AppError::database)?;
        if version_hit.is_some() {
            return Ok(true);
        }
        let page_hit = page::table
            .filter(page::upload_file_id.eq(id))
            .select(page::id)
            .first::<Uuid>(&mut connection)
            .await
            .optional()
            .map_err(AppError::database)?;
        if page_hit.is_some() {
            return Ok(true);
        }
        let project_hit = project::table
            .filter(project::upload_file_id.eq(id))
            .select(project::id)
            .first::<Uuid>(&mut connection)
            .await
            .optional()
            .map_err(AppError::database)?;
        if project_hit.is_some() {
            return Ok(true);
        }
        let account_hit = account::table
            .filter(account::profile_upload_file_id.eq(id))
            .select(account::id)
            .first::<Uuid>(&mut connection)
            .await
            .optional()
            .map_err(AppError::database)?;
        if account_hit.is_some() {
            return Ok(true);
        }
        let organization_hit = organization::table
            .filter(organization::logo_upload_file_id.eq(id))
            .select(organization::id)
            .first::<Uuid>(&mut connection)
            .await
            .optional()
            .map_err(AppError::database)?;
        if organization_hit.is_some() {
            return Ok(true);
        }
        upload_file_refs::table
            .filter(upload_file_refs::upload_file_id.eq(id))
            .select(upload_file_refs::upload_file_id)
            .first::<Uuid>(&mut connection)
            .await
            .optional()
            .map_err(AppError::database)
            .map(|row| row.is_some())
    }

    async fn reference_counts(&self, ids: &[Uuid]) -> Result<HashMap<Uuid, i64>, AppError> {
        if ids.is_empty() {
            return Ok(HashMap::new());
        }
        let mut connection = self.connection().await?;
        let rows = diesel::sql_query(
            "SELECT upload_id, COUNT(*)::bigint AS ref_count FROM ( \
                SELECT draft_upload_file_id AS upload_id FROM article WHERE draft_upload_file_id = ANY($1) \
                UNION ALL \
                SELECT published_upload_file_id AS upload_id FROM article WHERE published_upload_file_id = ANY($1) \
                UNION ALL \
                SELECT upload_file_id AS upload_id FROM article_version WHERE upload_file_id = ANY($1) \
                UNION ALL \
                SELECT upload_file_id AS upload_id FROM page WHERE upload_file_id = ANY($1) \
                UNION ALL \
                SELECT upload_file_id AS upload_id FROM project WHERE upload_file_id = ANY($1) \
                UNION ALL \
                SELECT profile_upload_file_id AS upload_id FROM account WHERE profile_upload_file_id = ANY($1) \
                UNION ALL \
                SELECT logo_upload_file_id AS upload_id FROM organization WHERE logo_upload_file_id = ANY($1) \
                UNION ALL \
                SELECT upload_file_id AS upload_id FROM upload_file_refs WHERE upload_file_id = ANY($1) \
             ) refs \
             GROUP BY upload_id",
        )
        .bind::<diesel::sql_types::Array<diesel::sql_types::Uuid>, _>(ids)
        .get_results::<ReferenceCountRow>(&mut connection)
        .await
        .map_err(AppError::database)?;
        Ok(rows
            .into_iter()
            .map(|row| (row.upload_id, row.ref_count))
            .collect())
    }

    async fn update_ai_metadata(
        &self,
        id: Uuid,
        update: AiMetadataUpdate,
    ) -> Result<Option<UploadFile>, AppError> {
        let mut connection = self.connection().await?;
        let existing = upload_files::table
            .find(id)
            .left_join(upload_file_metadata::table)
            .select((
                UploadFileRow::as_select(),
                Option::<UploadFileMetadataWithEmbeddingRow>::as_select(),
            ))
            .first::<(UploadFileRow, Option<UploadFileMetadataWithEmbeddingRow>)>(&mut connection)
            .await
            .optional()
            .map_err(AppError::database)?;
        let Some((file_row, existing_meta)) = existing else {
            return Ok(None);
        };
        let embedding = update
            .embedding
            .map(Vector::from)
            .or_else(|| existing_meta.as_ref().and_then(|m| m.embedding.clone()));
        let alt_text_edited = update
            .alt_text_edited
            .unwrap_or_else(|| existing_meta.as_ref().is_some_and(|m| m.alt_text_edited));
        let description_edited = update
            .description_edited
            .unwrap_or_else(|| existing_meta.as_ref().is_some_and(|m| m.description_edited));
        let tags_edited = update
            .tags_edited
            .unwrap_or_else(|| existing_meta.as_ref().is_some_and(|m| m.tags_edited));
        let failed_at = if update.clear_failure {
            None
        } else {
            existing_meta.as_ref().and_then(|m| m.enrichment_failed_at)
        };
        let attempts = if update.clear_failure {
            0
        } else {
            existing_meta.as_ref().map_or(0, |m| m.enrichment_attempts)
        };
        let saved_meta = diesel::insert_into(upload_file_metadata::table)
            .values(NewUploadFileMetadataRow {
                upload_file_id: id,
                alt_text: update.caption.clone(),
                description: update.description.clone(),
                tags: update.tags.clone(),
                indexed_at: update.indexed_at,
                embedding: embedding.clone(),
                alt_text_edited,
                description_edited,
                tags_edited,
                enrichment_attempts: attempts,
                enrichment_failed_at: failed_at,
            })
            .on_conflict(upload_file_metadata::upload_file_id)
            .do_update()
            .set((
                upload_file_metadata::alt_text.eq(update.caption),
                upload_file_metadata::description.eq(update.description),
                upload_file_metadata::tags.eq(update.tags),
                upload_file_metadata::embedding.eq(embedding),
                upload_file_metadata::indexed_at.eq(update.indexed_at),
                upload_file_metadata::alt_text_edited.eq(alt_text_edited),
                upload_file_metadata::description_edited.eq(description_edited),
                upload_file_metadata::tags_edited.eq(tags_edited),
                upload_file_metadata::enrichment_attempts.eq(attempts),
                upload_file_metadata::enrichment_failed_at.eq(failed_at),
            ))
            .returning(UploadFileMetadataRow::as_returning())
            .get_result::<UploadFileMetadataRow>(&mut connection)
            .await
            .map_err(AppError::database)?;
        let updated_file = diesel::update(upload_files::table.find(id))
            .set(upload_files::updated_at.eq(Utc::now()))
            .returning(UploadFileRow::as_returning())
            .get_result::<UploadFileRow>(&mut connection)
            .await
            .optional()
            .map_err(AppError::database)?;
        Ok(Some(upload_file_from(
            updated_file.unwrap_or(file_row),
            Some(saved_meta),
        )))
    }

    async fn list_references(&self, id: Uuid) -> Result<Vec<FileUsageRef>, AppError> {
        let mut connection = self.connection().await?;
        let rows = diesel::sql_query(
            "SELECT DISTINCT kind, ref_id, title, path FROM ( \
                SELECT 'article'::text AS kind, id AS ref_id, \
                       COALESCE(NULLIF(published_title, ''), NULLIF(draft_title, ''), slug, 'Untitled article') AS title, \
                       '/dashboard/blog/edit/' || id::text AS path \
                FROM article \
                WHERE draft_upload_file_id = $1 OR published_upload_file_id = $1 \
                UNION ALL \
                SELECT 'article'::text AS kind, a.id AS ref_id, \
                       COALESCE(NULLIF(a.published_title, ''), NULLIF(a.draft_title, ''), a.slug, 'Untitled article') AS title, \
                       '/dashboard/blog/edit/' || a.id::text AS path \
                FROM upload_file_refs r \
                JOIN article a ON a.id = r.owner_id \
                WHERE r.upload_file_id = $1 AND r.owner_kind = 'article' \
                UNION ALL \
                SELECT 'page'::text AS kind, id AS ref_id, \
                       COALESCE(NULLIF(title, ''), slug, 'Untitled page') AS title, \
                       '/dashboard/pages/edit/' || id::text AS path \
                FROM page \
                WHERE upload_file_id = $1 \
                UNION ALL \
                SELECT 'page'::text AS kind, p.id AS ref_id, \
                       COALESCE(NULLIF(p.title, ''), p.slug, 'Untitled page') AS title, \
                       '/dashboard/pages/edit/' || p.id::text AS path \
                FROM upload_file_refs r \
                JOIN page p ON p.id = r.owner_id \
                WHERE r.upload_file_id = $1 AND r.owner_kind = 'page' \
                UNION ALL \
                SELECT 'project'::text AS kind, id AS ref_id, \
                       COALESCE(NULLIF(title, ''), 'Untitled project') AS title, \
                       '/dashboard/projects/edit/' || id::text AS path \
                FROM project \
                WHERE upload_file_id = $1 \
                UNION ALL \
                SELECT 'project'::text AS kind, pr.id AS ref_id, \
                       COALESCE(NULLIF(pr.title, ''), 'Untitled project') AS title, \
                       '/dashboard/projects/edit/' || pr.id::text AS path \
                FROM upload_file_refs r \
                JOIN project pr ON pr.id = r.owner_id \
                WHERE r.upload_file_id = $1 AND r.owner_kind = 'project' \
                UNION ALL \
                SELECT 'profile'::text AS kind, id AS ref_id, \
                       COALESCE(NULLIF(name, ''), email, 'Author profile') AS title, \
                       '/dashboard/profile'::text AS path \
                FROM account \
                WHERE profile_upload_file_id = $1 \
                UNION ALL \
                SELECT 'organization'::text AS kind, id AS ref_id, \
                       COALESCE(NULLIF(name, ''), 'Organization') AS title, \
                       '/dashboard/settings'::text AS path \
                FROM organization \
                WHERE logo_upload_file_id = $1 \
            ) refs \
            ORDER BY kind, title",
        )
        .bind::<diesel::sql_types::Uuid, _>(id)
        .get_results::<UsageRefRow>(&mut connection)
        .await
        .map_err(AppError::database)?;
        Ok(rows
            .into_iter()
            .map(|row| FileUsageRef {
                kind: row.kind,
                id: row.ref_id,
                title: row.title,
                path: row.path,
            })
            .collect())
    }

    async fn find_similar(
        &self,
        id: Uuid,
        limit: usize,
    ) -> Result<Vec<UploadListing>, AppError> {
        if limit == 0 {
            return Ok(Vec::new());
        }
        let mut connection = self.connection().await?;
        let target_embedding = upload_file_metadata::table
            .find(id)
            .select(upload_file_metadata::embedding)
            .first::<Option<Vector>>(&mut connection)
            .await
            .optional()
            .map_err(AppError::database)?
            .flatten();
        let Some(embedding) = target_embedding else {
            return Ok(Vec::new());
        };
        let rows = upload_files::table
            .inner_join(upload_file_metadata::table)
            .filter(upload_files::id.ne(id))
            .filter(upload_files::s3_key.not_like(format!("{VARIANTS_PREFIX}%")))
            .filter(upload_files::archived_at.is_null())
            .filter(upload_file_metadata::embedding.is_not_null())
            .order(upload_file_metadata::embedding.cosine_distance(embedding))
            .limit(i64::try_from(limit).unwrap_or(6))
            .select((
                UploadFileRow::as_select(),
                UploadFileMetadataRow::as_select(),
            ))
            .load::<(UploadFileRow, UploadFileMetadataRow)>(&mut connection)
            .await
            .map_err(AppError::database)?;
        Ok(rows
            .into_iter()
            .map(|(row, meta)| listing_from(row, Some(meta)))
            .collect())
    }

    async fn set_archived(
        &self,
        keys: &[String],
        archived: bool,
    ) -> Result<Vec<String>, AppError> {
        if keys.is_empty() {
            return Ok(Vec::new());
        }
        let mut connection = self.connection().await?;
        let now = Utc::now();
        let archived_at = archived.then_some(now);
        diesel::update(upload_files::table.filter(upload_files::s3_key.eq_any(keys)))
            .set((
                upload_files::archived_at.eq(archived_at),
                upload_files::updated_at.eq(now),
            ))
            .returning(upload_files::s3_key)
            .get_results::<String>(&mut connection)
            .await
            .map_err(AppError::database)
    }

    async fn record_enrichment_failure(&self, id: Uuid, attempts: i32) -> Result<(), AppError> {
        let mut connection = self.connection().await?;
        let now = Utc::now();
        diesel::insert_into(upload_file_metadata::table)
            .values(NewUploadFileMetadataRow {
                upload_file_id: id,
                alt_text: None,
                description: None,
                tags: Vec::new(),
                indexed_at: None,
                embedding: None,
                alt_text_edited: false,
                description_edited: false,
                tags_edited: false,
                enrichment_attempts: attempts,
                enrichment_failed_at: Some(now),
            })
            .on_conflict(upload_file_metadata::upload_file_id)
            .do_update()
            .set((
                upload_file_metadata::enrichment_attempts.eq(attempts),
                upload_file_metadata::enrichment_failed_at.eq(Some(now)),
            ))
            .execute(&mut connection)
            .await
            .map_err(AppError::database)?;
        diesel::update(upload_files::table.find(id))
            .set(upload_files::updated_at.eq(now))
            .execute(&mut connection)
            .await
            .map(|_| ())
            .map_err(AppError::database)
    }

    async fn search_by_embedding(
        &self,
        directory: &str,
        embedding: &[f32],
        limit: usize,
    ) -> Result<Vec<SemanticCandidate>, AppError> {
        if embedding.is_empty() || limit == 0 {
            return Ok(Vec::new());
        }
        let directory = directory.trim().trim_matches('/');
        let mut connection = self.connection().await?;
        let vector = Vector::from(embedding.to_vec());
        let mut query = upload_files::table
            .inner_join(upload_file_metadata::table)
            .filter(upload_files::s3_key.not_like(format!("{VARIANTS_PREFIX}%")))
            .filter(upload_file_metadata::embedding.is_not_null())
            .into_boxed();
        if !directory.is_empty() {
            query = query.filter(
                upload_files::directory_path
                    .eq(directory)
                    .or(upload_files::directory_path.like(like_child_pattern(directory))),
            );
        }
        let rows = query
            .order(upload_file_metadata::embedding.cosine_distance(vector.clone()))
            .limit(i64::try_from(limit).unwrap_or(i64::MAX))
            .select((
                UploadFileRow::as_select(),
                UploadFileMetadataRow::as_select(),
                upload_file_metadata::embedding.cosine_distance(vector),
            ))
            .load::<(UploadFileRow, UploadFileMetadataRow, Option<f64>)>(&mut connection)
            .await
            .map_err(AppError::database)?;
        Ok(rows
            .into_iter()
            .map(|(row, meta, distance)| SemanticCandidate {
                listing: listing_from(row, Some(meta)),
                similarity: (1.0 - distance.unwrap_or(1.0)).clamp(0.0, 1.0) as f32,
            })
            .collect())
    }

    async fn rename_prefix(
        &self,
        old_prefix: &str,
        new_prefix: &str,
        url_prefix: &str,
    ) -> Result<(), AppError> {
        let mut connection = self.connection().await?;
        let marker = if old_prefix.ends_with('/') {
            old_prefix.to_owned()
        } else {
            format!("{old_prefix}/")
        };
        let rows = upload_files::table
            .filter(
                upload_files::s3_key
                    .like(format!("{old_prefix}%"))
                    .or(upload_files::s3_key.eq(marker)),
            )
            .select(UploadFileRow::as_select())
            .load::<UploadFileRow>(&mut connection)
            .await
            .map_err(AppError::database)?;
        for row in rows {
            let new_key = row.s3_key.replacen(old_prefix, new_prefix, 1);
            let new_url = public_url(url_prefix, &new_key);
            let directory = parent_directory(&new_key);
            let filename = object_filename(&new_key);
            let new_web_key = row
                .web_key
                .as_ref()
                .map(|_| VariantKind::Web.key_for(&new_key));
            let new_preview_key = row
                .preview_key
                .as_ref()
                .map(|_| VariantKind::Preview.key_for(&new_key));
            diesel::update(upload_files::table.find(row.id))
                .set((
                    upload_files::web_key.eq(new_web_key),
                    upload_files::preview_key.eq(new_preview_key),
                    upload_files::s3_key.eq(&new_key),
                    upload_files::public_url.eq(&new_url),
                    upload_files::filename.eq(&filename),
                    upload_files::directory_path.eq(&directory),
                    upload_files::updated_at.eq(Utc::now()),
                ))
                .execute(&mut connection)
                .await
                .map_err(AppError::database)?;
            rewrite_stored_url(&mut connection, &row.public_url, &new_url).await?;
        }
        Ok(())
    }

    async fn replace_body_refs(
        &self,
        owner_kind: &str,
        owner_id: Uuid,
        upload_ids: &[Uuid],
    ) -> Result<(), AppError> {
        let mut connection = self.connection().await?;
        diesel::delete(
            upload_file_refs::table.filter(
                upload_file_refs::owner_kind
                    .eq(owner_kind)
                    .and(upload_file_refs::owner_id.eq(owner_id)),
            ),
        )
        .execute(&mut connection)
        .await
        .map_err(AppError::database)?;
        for upload_id in upload_ids {
            diesel::insert_into(upload_file_refs::table)
                .values((
                    upload_file_refs::upload_file_id.eq(upload_id),
                    upload_file_refs::owner_kind.eq(owner_kind),
                    upload_file_refs::owner_id.eq(owner_id),
                ))
                .execute(&mut connection)
                .await
                .map_err(AppError::database)?;
        }
        Ok(())
    }

    async fn attach_unlinked_images(&self, file: &UploadFile) -> Result<(), AppError> {
        let patterns = unlinked_image_like_patterns(file);
        let mut connection = self.connection().await?;
        let draft_ids = matching_image_ids(
            &mut connection,
            file,
            &patterns,
            "SELECT id, coalesce(draft_image_url, '') AS image_url \
             FROM article \
             WHERE draft_upload_file_id IS NULL \
               AND coalesce(draft_image_url, '') <> '' \
               AND (draft_image_url = $1 \
                    OR draft_image_url LIKE $2 ESCAPE '\\' \
                    OR draft_image_url LIKE $3 ESCAPE '\\')",
        )
        .await?;
        if !draft_ids.is_empty() {
            diesel::update(
                article::table.filter(
                    article::id
                        .eq_any(&draft_ids)
                        .and(article::draft_upload_file_id.is_null()),
                ),
            )
            .set(article::draft_upload_file_id.eq(file.id))
            .execute(&mut connection)
            .await
            .map_err(AppError::database)?;
        }
        let published_ids = matching_image_ids(
            &mut connection,
            file,
            &patterns,
            "SELECT id, coalesce(published_image_url, '') AS image_url \
             FROM article \
             WHERE published_upload_file_id IS NULL \
               AND coalesce(published_image_url, '') <> '' \
               AND (published_image_url = $1 \
                    OR published_image_url LIKE $2 ESCAPE '\\' \
                    OR published_image_url LIKE $3 ESCAPE '\\')",
        )
        .await?;
        if !published_ids.is_empty() {
            diesel::update(
                article::table.filter(
                    article::id
                        .eq_any(&published_ids)
                        .and(article::published_upload_file_id.is_null()),
                ),
            )
            .set(article::published_upload_file_id.eq(file.id))
            .execute(&mut connection)
            .await
            .map_err(AppError::database)?;
        }
        let version_ids = matching_image_ids(
            &mut connection,
            file,
            &patterns,
            "SELECT id, coalesce(image_url, '') AS image_url \
             FROM article_version \
             WHERE upload_file_id IS NULL \
               AND coalesce(image_url, '') <> '' \
               AND (image_url = $1 OR image_url LIKE $2 ESCAPE '\\' OR image_url LIKE $3 ESCAPE '\\')",
        )
        .await?;
        if !version_ids.is_empty() {
            diesel::update(
                article_version::table.filter(
                    article_version::id
                        .eq_any(&version_ids)
                        .and(article_version::upload_file_id.is_null()),
                ),
            )
            .set(article_version::upload_file_id.eq(file.id))
            .execute(&mut connection)
            .await
            .map_err(AppError::database)?;
        }
        Ok(())
    }
}

#[derive(Debug, diesel::QueryableByName)]
struct ReferenceCountRow {
    #[diesel(sql_type = diesel::sql_types::Uuid)]
    upload_id: Uuid,
    #[diesel(sql_type = diesel::sql_types::BigInt)]
    ref_count: i64,
}

#[derive(Debug, diesel::QueryableByName)]
struct UsageRefRow {
    #[diesel(sql_type = diesel::sql_types::Text)]
    kind: String,
    #[diesel(sql_type = diesel::sql_types::Uuid)]
    ref_id: Uuid,
    #[diesel(sql_type = diesel::sql_types::Text)]
    title: String,
    #[diesel(sql_type = diesel::sql_types::Text)]
    path: String,
}

#[derive(Debug, diesel::QueryableByName)]
struct UnlinkedImageRow {
    #[diesel(sql_type = diesel::sql_types::Uuid)]
    id: Uuid,
    #[diesel(sql_type = diesel::sql_types::Text)]
    image_url: String,
}

async fn matching_image_ids(
    connection: &mut diesel_async::AsyncPgConnection,
    file: &UploadFile,
    patterns: &[String; 2],
    query: &str,
) -> Result<Vec<Uuid>, AppError> {
    let rows = diesel::sql_query(query)
        .bind::<diesel::sql_types::Text, _>(&file.public_url)
        .bind::<diesel::sql_types::Text, _>(&patterns[0])
        .bind::<diesel::sql_types::Text, _>(&patterns[1])
        .get_results::<UnlinkedImageRow>(connection)
        .await
        .map_err(AppError::database)?;
    Ok(rows
        .into_iter()
        .filter(|row| urls_match_upload(&row.image_url, file))
        .map(|row| row.id)
        .collect())
}

fn listing_from(row: UploadFileRow, meta: Option<UploadFileMetadataRow>) -> UploadListing {
    let created_at = row.created_at;
    UploadListing {
        created_at,
        file: upload_file_from(row, meta),
    }
}

/// `directory/%` with `%`, `_`, and `\` escaped. Postgres LIKE uses `\` as its
/// default escape character, including for bound parameters.
fn like_child_pattern(directory: &str) -> String {
    let mut escaped = String::new();
    for ch in directory.chars() {
        if matches!(ch, '%' | '_' | '\\') {
            escaped.push('\\');
        }
        escaped.push(ch);
    }
    escaped.push_str("/%");
    escaped
}

fn upload_file_from(row: UploadFileRow, meta: Option<UploadFileMetadataRow>) -> UploadFile {
    let (
        alt_text,
        description,
        tags,
        indexed_at,
        alt_text_edited,
        description_edited,
        tags_edited,
        enrichment_attempts,
        enrichment_failed_at,
    ) = match meta {
        Some(meta) => (
            meta.alt_text,
            meta.description,
            meta.tags,
            meta.indexed_at,
            meta.alt_text_edited,
            meta.description_edited,
            meta.tags_edited,
            meta.enrichment_attempts,
            meta.enrichment_failed_at,
        ),
        None => (None, None, Vec::new(), None, false, false, false, 0, None),
    };
    UploadFile {
        id: row.id,
        s3_key: row.s3_key,
        public_url: row.public_url,
        filename: row.filename,
        directory_path: row.directory_path,
        content_type: row.content_type,
        byte_size: row.byte_size,
        width: row.width,
        height: row.height,
        blurhash: row.blurhash,
        created_by: row.created_by,
        web: stored_variant(
            row.web_key,
            row.web_content_type,
            row.web_byte_size,
            row.web_width,
            row.web_height,
        ),
        preview: stored_variant(
            row.preview_key,
            row.preview_content_type,
            row.preview_byte_size,
            row.preview_width,
            row.preview_height,
        ),
        alt_text,
        description,
        tags,
        indexed_at,
        alt_text_edited,
        description_edited,
        tags_edited,
        enrichment_attempts,
        enrichment_failed_at,
        archived_at: row.archived_at,
    }
}

fn stored_variant(
    key: Option<String>,
    content_type: Option<String>,
    byte_size: Option<i64>,
    width: Option<i32>,
    height: Option<i32>,
) -> Option<StoredVariant> {
    Some(StoredVariant {
        key: key?,
        content_type: content_type?,
        byte_size: byte_size?,
        width: width?,
        height: height?,
    })
}

pub fn asset_map(files: Vec<UploadFile>) -> HashMap<Uuid, ImageAsset> {
    files
        .into_iter()
        .map(|file| {
            let id = file.id;
            (id, file.asset())
        })
        .collect()
}

pub fn markdown_image_urls(content: &str) -> Vec<String> {
    let mut urls = Vec::new();
    let mut rest = content;
    while let Some(start) = rest.find("![") {
        rest = &rest[start + 2..];
        let Some(alt_end) = rest.find("](") else {
            break;
        };
        rest = &rest[alt_end + 2..];
        let Some(url_end) = rest.find(')') else {
            break;
        };
        let url = rest[..url_end].trim();
        if !url.is_empty() {
            urls.push(url.to_owned());
        }
        rest = &rest[url_end + 1..];
    }
    urls
}

async fn rewrite_stored_url(
    connection: &mut diesel_async::AsyncPgConnection,
    old_url: &str,
    new_url: &str,
) -> Result<(), AppError> {
    diesel::sql_query("UPDATE article SET draft_image_url = $2 WHERE draft_image_url = $1")
        .bind::<diesel::sql_types::Text, _>(old_url)
        .bind::<diesel::sql_types::Text, _>(new_url)
        .execute(connection)
        .await
        .map_err(AppError::database)?;
    diesel::sql_query("UPDATE article SET published_image_url = $2 WHERE published_image_url = $1")
        .bind::<diesel::sql_types::Text, _>(old_url)
        .bind::<diesel::sql_types::Text, _>(new_url)
        .execute(connection)
        .await
        .map_err(AppError::database)?;
    diesel::sql_query(
        "UPDATE article SET draft_content = replace(draft_content, $1, $2) WHERE strpos(draft_content, $1) > 0",
    )
    .bind::<diesel::sql_types::Text, _>(old_url)
    .bind::<diesel::sql_types::Text, _>(new_url)
    .execute(connection)
    .await
    .map_err(AppError::database)?;
    diesel::sql_query(
        "UPDATE article SET published_content = replace(published_content, $1, $2) WHERE strpos(published_content, $1) > 0",
    )
    .bind::<diesel::sql_types::Text, _>(old_url)
    .bind::<diesel::sql_types::Text, _>(new_url)
    .execute(connection)
    .await
    .map_err(AppError::database)?;
    diesel::sql_query("UPDATE article_version SET image_url = $2 WHERE image_url = $1")
        .bind::<diesel::sql_types::Text, _>(old_url)
        .bind::<diesel::sql_types::Text, _>(new_url)
        .execute(connection)
        .await
        .map_err(AppError::database)?;
    diesel::sql_query(
        "UPDATE article_version SET content = replace(content, $1, $2) WHERE strpos(content, $1) > 0",
    )
    .bind::<diesel::sql_types::Text, _>(old_url)
    .bind::<diesel::sql_types::Text, _>(new_url)
    .execute(connection)
    .await
    .map_err(AppError::database)?;
    diesel::sql_query("UPDATE page SET image_url = $2 WHERE image_url = $1")
        .bind::<diesel::sql_types::Text, _>(old_url)
        .bind::<diesel::sql_types::Text, _>(new_url)
        .execute(connection)
        .await
        .map_err(AppError::database)?;
    diesel::sql_query(
        "UPDATE page SET content = replace(content, $1, $2) WHERE strpos(content, $1) > 0",
    )
    .bind::<diesel::sql_types::Text, _>(old_url)
    .bind::<diesel::sql_types::Text, _>(new_url)
    .execute(connection)
    .await
    .map_err(AppError::database)?;
    diesel::sql_query("UPDATE project SET image_url = $2 WHERE image_url = $1")
        .bind::<diesel::sql_types::Text, _>(old_url)
        .bind::<diesel::sql_types::Text, _>(new_url)
        .execute(connection)
        .await
        .map_err(AppError::database)?;
    diesel::sql_query("UPDATE account SET profile_image = $2 WHERE profile_image = $1")
        .bind::<diesel::sql_types::Text, _>(old_url)
        .bind::<diesel::sql_types::Text, _>(new_url)
        .execute(connection)
        .await
        .map_err(AppError::database)?;
    diesel::sql_query("UPDATE organization SET logo_url = $2 WHERE logo_url = $1")
        .bind::<diesel::sql_types::Text, _>(old_url)
        .bind::<diesel::sql_types::Text, _>(new_url)
        .execute(connection)
        .await
        .map_err(AppError::database)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::like_child_pattern;

    #[test]
    fn like_pattern_escapes_wildcards() {
        assert_eq!(like_child_pattern("images"), "images/%");
        assert_eq!(like_child_pattern("a_b%c\\d"), "a\\_b\\%c\\\\d/%");
    }
}
