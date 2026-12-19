use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::core::book::{
    Book, BookCreateRequest as CoreCreateRequest, BookListOptions, BookListResult,
    BookUpdateRequest as CoreUpdateRequest, GoodreadsSyncResult, ReadsSettings,
};

#[derive(Debug, Serialize, ToSchema)]
pub struct BookResponse {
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

impl From<Book> for BookResponse {
    fn from(value: Book) -> Self {
        Self {
            id: value.id,
            goodreads_book_id: value.goodreads_book_id,
            title: value.title,
            author: value.author,
            isbn: value.isbn,
            cover_url: value.cover_url,
            goodreads_url: value.goodreads_url,
            shelf: value.shelf,
            rating: value.rating,
            read_at: value.read_at,
            goodreads_review: value.goodreads_review,
            review: value.review,
            is_favorite: value.is_favorite,
            is_bookmarked: value.is_bookmarked,
            sort_order: value.sort_order,
            created_at: value.created_at,
            updated_at: value.updated_at,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ReadsSettingsResponse {
    pub goodreads_profile_url: String,
    pub goodreads_last_synced_at: Option<DateTime<Utc>>,
}

impl From<ReadsSettings> for ReadsSettingsResponse {
    fn from(value: ReadsSettings) -> Self {
        Self {
            goodreads_profile_url: value.goodreads_profile_url,
            goodreads_last_synced_at: value.goodreads_last_synced_at,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct BookListResponse {
    pub books: Vec<BookResponse>,
    pub total: i64,
    pub page: i64,
    pub per_page: i64,
    pub total_pages: i64,
    pub goodreads_profile_url: String,
    pub goodreads_last_synced_at: Option<DateTime<Utc>>,
}

impl From<BookListResult> for BookListResponse {
    fn from(value: BookListResult) -> Self {
        Self {
            books: value.books.into_iter().map(BookResponse::from).collect(),
            total: value.total,
            page: value.page,
            per_page: value.per_page,
            total_pages: value.total_pages,
            goodreads_profile_url: value.settings.goodreads_profile_url,
            goodreads_last_synced_at: value.settings.goodreads_last_synced_at,
        }
    }
}

#[derive(Debug, Default, Deserialize, IntoParams)]
pub struct BookListQuery {
    pub shelf: Option<String>,
    pub favorite: Option<bool>,
    pub bookmarked: Option<bool>,
    pub page: Option<i64>,
    #[serde(rename = "perPage")]
    pub per_page: Option<i64>,
}

impl BookListQuery {
    pub fn into_options(self) -> BookListOptions {
        BookListOptions {
            shelf: self.shelf.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty()),
            favorite_only: self.favorite.unwrap_or(false),
            bookmarked_only: self.bookmarked.unwrap_or(false),
            page: self.page.unwrap_or(1),
            per_page: self.per_page.unwrap_or(100),
        }
    }
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct BookCreateRequest {
    pub title: String,
    #[serde(default)]
    pub author: String,
    pub isbn: Option<String>,
    #[serde(default)]
    pub cover_url: String,
    #[serde(default)]
    pub goodreads_url: String,
    #[serde(default)]
    pub shelf: String,
    pub rating: Option<i16>,
    pub read_at: Option<DateTime<Utc>>,
    #[serde(default)]
    pub review: String,
    #[serde(default)]
    pub is_favorite: bool,
    #[serde(default)]
    pub is_bookmarked: bool,
    #[serde(default)]
    pub sort_order: i32,
}

impl From<BookCreateRequest> for CoreCreateRequest {
    fn from(value: BookCreateRequest) -> Self {
        Self {
            title: value.title,
            author: value.author,
            isbn: value.isbn,
            cover_url: value.cover_url,
            goodreads_url: value.goodreads_url,
            shelf: value.shelf,
            rating: value.rating,
            read_at: value.read_at,
            review: value.review,
            is_favorite: value.is_favorite,
            is_bookmarked: value.is_bookmarked,
            sort_order: value.sort_order,
        }
    }
}

#[derive(Debug, Default, Deserialize, ToSchema)]
pub struct BookUpdateRequest {
    pub title: Option<String>,
    pub author: Option<String>,
    pub isbn: Option<String>,
    pub cover_url: Option<String>,
    pub goodreads_url: Option<String>,
    pub shelf: Option<String>,
    pub rating: Option<i16>,
    #[serde(default)]
    pub clear_rating: bool,
    pub read_at: Option<DateTime<Utc>>,
    pub review: Option<String>,
    pub is_favorite: Option<bool>,
    pub is_bookmarked: Option<bool>,
    pub sort_order: Option<i32>,
}

impl From<BookUpdateRequest> for CoreUpdateRequest {
    fn from(value: BookUpdateRequest) -> Self {
        let rating = if value.clear_rating {
            Some(None)
        } else {
            value.rating.map(Some)
        };
        Self {
            title: value.title,
            author: value.author,
            isbn: value.isbn.map(Some),
            cover_url: value.cover_url,
            goodreads_url: value.goodreads_url,
            shelf: value.shelf,
            rating,
            read_at: value.read_at.map(Some),
            review: value.review,
            is_favorite: value.is_favorite,
            is_bookmarked: value.is_bookmarked,
            sort_order: value.sort_order,
        }
    }
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ReadsSettingsUpdateRequest {
    pub goodreads_profile_url: String,
}

#[derive(Debug, Default, Deserialize, ToSchema)]
pub struct GoodreadsSyncRequest {
    pub goodreads_profile_url: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct GoodreadsSyncResponse {
    pub synced: usize,
    pub created: usize,
    pub updated: usize,
    pub goodreads_profile_url: String,
    pub goodreads_last_synced_at: Option<DateTime<Utc>>,
}

impl From<GoodreadsSyncResult> for GoodreadsSyncResponse {
    fn from(value: GoodreadsSyncResult) -> Self {
        Self {
            synced: value.synced,
            created: value.created,
            updated: value.updated,
            goodreads_profile_url: value.settings.goodreads_profile_url,
            goodreads_last_synced_at: value.settings.goodreads_last_synced_at,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct BookDeletedResponse {
    pub deleted: bool,
}
