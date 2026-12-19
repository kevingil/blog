use async_trait::async_trait;
use uuid::Uuid;

use crate::error::AppError;

use super::{Book, BookListOptions, GoodreadsBookEntry, ReadsSettings};

#[async_trait]
pub trait BookRepository: Send + Sync {
    async fn find_by_id(&self, id: Uuid) -> Result<Book, AppError>;
    async fn find_by_goodreads_id(&self, goodreads_book_id: &str) -> Result<Option<Book>, AppError>;
    async fn list(&self, options: BookListOptions) -> Result<(Vec<Book>, i64), AppError>;
    async fn save(&self, book: &mut Book) -> Result<(), AppError>;
    async fn delete(&self, id: Uuid) -> Result<(), AppError>;
    async fn get_settings(&self) -> Result<ReadsSettings, AppError>;
    async fn save_settings(&self, settings: &ReadsSettings) -> Result<(), AppError>;
}

#[async_trait]
pub trait GoodreadsFeedClient: Send + Sync {
    async fn fetch_shelf_books(
        &self,
        profile_url: &str,
    ) -> Result<Vec<GoodreadsBookEntry>, AppError>;
}
