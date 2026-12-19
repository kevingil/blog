use chrono::{DateTime, Utc};
use diesel::{Identifiable, Insertable, Queryable, Selectable};
use pgvector::Vector;
use uuid::Uuid;

use crate::schema::upload_files;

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
    pub ai_caption: Option<String>,
    pub ai_description: Option<String>,
    pub ai_tags: Vec<String>,
    pub ai_indexed_at: Option<DateTime<Utc>>,
    pub ai_embedding: Option<Vector>,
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
