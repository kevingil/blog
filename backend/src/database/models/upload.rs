use chrono::{DateTime, Utc};
use diesel::{Identifiable, Insertable, Queryable, Selectable};
use pgvector::Vector;
use uuid::Uuid;

use crate::schema::{upload_file_metadata, upload_files};

#[derive(Debug, Clone, Queryable, Selectable, Identifiable)]
#[diesel(table_name = upload_files)]
#[diesel(check_for_backend(diesel::pg::Pg))]
pub struct UploadFileRow {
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
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub web_key: Option<String>,
    pub web_content_type: Option<String>,
    pub web_byte_size: Option<i64>,
    pub web_width: Option<i32>,
    pub web_height: Option<i32>,
    pub preview_key: Option<String>,
    pub preview_content_type: Option<String>,
    pub preview_byte_size: Option<i64>,
    pub preview_width: Option<i32>,
    pub preview_height: Option<i32>,
    pub variants_generated_at: Option<DateTime<Utc>>,
    pub archived_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Insertable)]
#[diesel(table_name = upload_files)]
pub struct NewUploadFileRow {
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
    pub web_key: Option<String>,
    pub web_content_type: Option<String>,
    pub web_byte_size: Option<i64>,
    pub web_width: Option<i32>,
    pub web_height: Option<i32>,
    pub preview_key: Option<String>,
    pub preview_content_type: Option<String>,
    pub preview_byte_size: Option<i64>,
    pub preview_width: Option<i32>,
    pub preview_height: Option<i32>,
    pub variants_generated_at: Option<DateTime<Utc>>,
}

/// Lightweight projection of `upload_file_metadata` without the 1536-dim vector
/// so file listings and lookups don't pull 6 KB embeddings over the wire.
#[derive(Debug, Clone, Queryable, Selectable)]
#[diesel(table_name = upload_file_metadata)]
#[diesel(check_for_backend(diesel::pg::Pg))]
pub struct UploadFileMetadataRow {
    pub upload_file_id: Uuid,
    pub alt_text: Option<String>,
    pub description: Option<String>,
    pub tags: Vec<String>,
    pub indexed_at: Option<DateTime<Utc>>,
    pub alt_text_edited: bool,
    pub description_edited: bool,
    pub tags_edited: bool,
    pub enrichment_attempts: i32,
    pub enrichment_failed_at: Option<DateTime<Utc>>,
}

/// Full `upload_file_metadata` projection including `embedding`, used when
/// updating metadata or computing vector similarity.
#[derive(Debug, Clone, Queryable, Selectable)]
#[diesel(table_name = upload_file_metadata)]
#[diesel(check_for_backend(diesel::pg::Pg))]
pub struct UploadFileMetadataWithEmbeddingRow {
    pub upload_file_id: Uuid,
    pub alt_text: Option<String>,
    pub description: Option<String>,
    pub tags: Vec<String>,
    pub indexed_at: Option<DateTime<Utc>>,
    pub embedding: Option<Vector>,
    pub alt_text_edited: bool,
    pub description_edited: bool,
    pub tags_edited: bool,
    pub enrichment_attempts: i32,
    pub enrichment_failed_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Insertable)]
#[diesel(table_name = upload_file_metadata)]
pub struct NewUploadFileMetadataRow {
    pub upload_file_id: Uuid,
    pub alt_text: Option<String>,
    pub description: Option<String>,
    pub tags: Vec<String>,
    pub indexed_at: Option<DateTime<Utc>>,
    pub embedding: Option<Vector>,
    pub alt_text_edited: bool,
    pub description_edited: bool,
    pub tags_edited: bool,
    pub enrichment_attempts: i32,
    pub enrichment_failed_at: Option<DateTime<Utc>>,
}
