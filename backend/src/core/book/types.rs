use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Book {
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReadsSettings {
    pub goodreads_profile_url: String,
    pub goodreads_last_synced_at: Option<DateTime<Utc>>,
}

impl Default for ReadsSettings {
    fn default() -> Self {
        Self {
            goodreads_profile_url: String::new(),
            goodreads_last_synced_at: None,
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct BookListOptions {
    pub shelf: Option<String>,
    pub favorite_only: bool,
    pub bookmarked_only: bool,
    pub page: i64,
    pub per_page: i64,
}

#[derive(Debug, Clone)]
pub struct BookListResult {
    pub books: Vec<Book>,
    pub total: i64,
    pub page: i64,
    pub per_page: i64,
    pub total_pages: i64,
    pub settings: ReadsSettings,
}

#[derive(Debug, Clone, Default)]
pub struct BookCreateRequest {
    pub title: String,
    pub author: String,
    pub isbn: Option<String>,
    pub cover_url: String,
    pub goodreads_url: String,
    pub shelf: String,
    pub rating: Option<i16>,
    pub read_at: Option<DateTime<Utc>>,
    pub review: String,
    pub is_favorite: bool,
    pub is_bookmarked: bool,
    pub sort_order: i32,
}

#[derive(Debug, Clone, Default)]
pub struct BookUpdateRequest {
    pub title: Option<String>,
    pub author: Option<String>,
    pub isbn: Option<Option<String>>,
    pub cover_url: Option<String>,
    pub goodreads_url: Option<String>,
    pub shelf: Option<String>,
    pub rating: Option<Option<i16>>,
    pub read_at: Option<Option<DateTime<Utc>>>,
    pub review: Option<String>,
    pub is_favorite: Option<bool>,
    pub is_bookmarked: Option<bool>,
    pub sort_order: Option<i32>,
}

/// One book parsed from a public Goodreads shelf RSS feed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GoodreadsBookEntry {
    pub goodreads_book_id: String,
    pub title: String,
    pub author: String,
    pub isbn: Option<String>,
    pub cover_url: String,
    pub goodreads_url: String,
    pub shelf: String,
    pub rating: Option<i16>,
    pub read_at: Option<DateTime<Utc>>,
    pub goodreads_review: String,
    pub is_favorite_shelf: bool,
}

#[derive(Debug, Clone)]
pub struct GoodreadsSyncResult {
    pub synced: usize,
    pub created: usize,
    pub updated: usize,
    pub settings: ReadsSettings,
}
