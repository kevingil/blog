use chrono::{DateTime, Utc};
use diesel::{Identifiable, Insertable, Queryable, Selectable};
use uuid::Uuid;

use crate::{
    core::book::{Book, ReadsSettings},
    schema::{book, reads_settings},
};

#[derive(Debug, Clone, Queryable, Selectable, Identifiable)]
#[diesel(table_name = book)]
#[diesel(check_for_backend(diesel::pg::Pg))]
pub struct BookRow {
    pub id: Uuid,
    pub goodreads_book_id: Option<String>,
    pub title: String,
    pub author: String,
    pub isbn: Option<String>,
    pub cover_url: String,
    pub goodreads_url: String,
    pub shelf: String,
    pub rating: Option<i16>,
    pub read_at: Option<DateTime<Utc>>,
    pub goodreads_review: String,
    pub review: String,
    pub is_favorite: bool,
    pub is_bookmarked: bool,
    pub sort_order: i32,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Insertable)]
#[diesel(table_name = book)]
pub struct NewBookRow<'a> {
    pub id: Uuid,
    pub goodreads_book_id: Option<&'a str>,
    pub title: &'a str,
    pub author: &'a str,
    pub isbn: Option<&'a str>,
    pub cover_url: &'a str,
    pub goodreads_url: &'a str,
    pub shelf: &'a str,
    pub rating: Option<i16>,
    pub read_at: Option<DateTime<Utc>>,
    pub goodreads_review: &'a str,
    pub review: &'a str,
    pub is_favorite: bool,
    pub is_bookmarked: bool,
    pub sort_order: i32,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl From<BookRow> for Book {
    fn from(row: BookRow) -> Self {
        Self {
            id: row.id,
            goodreads_book_id: row.goodreads_book_id,
            title: row.title,
            author: row.author,
            isbn: row.isbn,
            cover_url: row.cover_url,
            goodreads_url: row.goodreads_url,
            shelf: row.shelf,
            rating: row.rating,
            read_at: row.read_at,
            goodreads_review: row.goodreads_review,
            review: row.review,
            is_favorite: row.is_favorite,
            is_bookmarked: row.is_bookmarked,
            sort_order: row.sort_order,
            created_at: row.created_at,
            updated_at: row.updated_at,
        }
    }
}

#[derive(Debug, Clone, Queryable, Selectable, Identifiable)]
#[diesel(table_name = reads_settings)]
#[diesel(check_for_backend(diesel::pg::Pg))]
pub struct ReadsSettingsRow {
    pub id: i32,
    pub goodreads_profile_url: String,
    pub goodreads_last_synced_at: Option<DateTime<Utc>>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Insertable)]
#[diesel(table_name = reads_settings)]
pub struct NewReadsSettingsRow<'a> {
    pub id: i32,
    pub goodreads_profile_url: &'a str,
    pub goodreads_last_synced_at: Option<DateTime<Utc>>,
    pub updated_at: DateTime<Utc>,
}

impl From<ReadsSettingsRow> for ReadsSettings {
    fn from(row: ReadsSettingsRow) -> Self {
        Self {
            goodreads_profile_url: row.goodreads_profile_url,
            goodreads_last_synced_at: row.goodreads_last_synced_at,
        }
    }
}
