use std::sync::Arc;

use chrono::Utc;
use uuid::Uuid;

use crate::error::AppError;

use super::{
    Book, BookCreateRequest, BookListOptions, BookListResult, BookRepository, BookUpdateRequest,
    GoodreadsFeedClient, GoodreadsSyncResult, ReadsSettings,
};

#[derive(Clone)]
pub struct BookService {
    repository: Arc<dyn BookRepository>,
    goodreads: Option<Arc<dyn GoodreadsFeedClient>>,
}

impl BookService {
    pub fn new(repository: Arc<dyn BookRepository>) -> Self {
        Self {
            repository,
            goodreads: None,
        }
    }

    pub fn with_goodreads(mut self, client: Arc<dyn GoodreadsFeedClient>) -> Self {
        self.goodreads = Some(client);
        self
    }

    pub async fn get_by_id(&self, id: Uuid) -> Result<Book, AppError> {
        self.repository.find_by_id(id).await
    }

    pub async fn list(&self, mut options: BookListOptions) -> Result<BookListResult, AppError> {
        if options.page <= 0 {
            options.page = 1;
        }
        if options.per_page <= 0 {
            options.per_page = 50;
        }
        if options.per_page > 200 {
            options.per_page = 200;
        }
        let page = options.page;
        let per_page = options.per_page;

        let (books, total) = self.repository.list(options).await?;
        let settings = self.repository.get_settings().await.unwrap_or_default();
        let total_pages = if total == 0 {
            0
        } else {
            ((total - 1) / per_page) + 1
        };

        Ok(BookListResult {
            books,
            total,
            page,
            per_page,
            total_pages,
            settings,
        })
    }

    pub async fn create(&self, request: BookCreateRequest) -> Result<Book, AppError> {
        let title = request.title.trim().to_owned();
        if title.is_empty() {
            return Err(AppError::InvalidInput("Book title is required".to_owned()));
        }
        validate_rating(request.rating)?;
        let shelf = normalize_shelf(&request.shelf)?;
        let now = Utc::now();

        let mut book = Book {
            id: Uuid::new_v4(),
            goodreads_book_id: None,
            title,
            author: request.author.trim().to_owned(),
            isbn: request.isbn.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty()),
            cover_url: request.cover_url.trim().to_owned(),
            goodreads_url: request.goodreads_url.trim().to_owned(),
            shelf,
            rating: request.rating,
            read_at: request.read_at,
            goodreads_review: String::new(),
            review: request.review,
            is_favorite: request.is_favorite,
            is_bookmarked: request.is_bookmarked,
            sort_order: request.sort_order,
            created_at: now,
            updated_at: now,
        };
        self.repository.save(&mut book).await?;
        Ok(book)
    }

    pub async fn update(&self, id: Uuid, request: BookUpdateRequest) -> Result<Book, AppError> {
        let mut book = self.repository.find_by_id(id).await?;

        if let Some(title) = request.title {
            let trimmed = title.trim().to_owned();
            if trimmed.is_empty() {
                return Err(AppError::InvalidInput("Book title cannot be empty".to_owned()));
            }
            book.title = trimmed;
        }
        if let Some(author) = request.author {
            book.author = author.trim().to_owned();
        }
        if let Some(isbn) = request.isbn {
            book.isbn = isbn.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
        }
        if let Some(cover_url) = request.cover_url {
            book.cover_url = cover_url.trim().to_owned();
        }
        if let Some(goodreads_url) = request.goodreads_url {
            book.goodreads_url = goodreads_url.trim().to_owned();
        }
        if let Some(shelf) = request.shelf {
            book.shelf = normalize_shelf(&shelf)?;
        }
        if let Some(rating) = request.rating {
            validate_rating(rating)?;
            book.rating = rating;
        }
        if let Some(read_at) = request.read_at {
            book.read_at = read_at;
        }
        if let Some(review) = request.review {
            book.review = review;
        }
        if let Some(is_favorite) = request.is_favorite {
            book.is_favorite = is_favorite;
        }
        if let Some(is_bookmarked) = request.is_bookmarked {
            book.is_bookmarked = is_bookmarked;
        }
        if let Some(sort_order) = request.sort_order {
            book.sort_order = sort_order;
        }

        book.updated_at = Utc::now();
        self.repository.save(&mut book).await?;
        Ok(book)
    }

    pub async fn delete(&self, id: Uuid) -> Result<(), AppError> {
        self.repository.delete(id).await
    }

    pub async fn get_settings(&self) -> Result<ReadsSettings, AppError> {
        self.repository.get_settings().await
    }

    pub async fn update_settings(&self, goodreads_profile_url: String) -> Result<ReadsSettings, AppError> {
        let mut settings = self.repository.get_settings().await.unwrap_or_default();
        settings.goodreads_profile_url = goodreads_profile_url.trim().to_owned();
        self.repository.save_settings(&settings).await?;
        Ok(settings)
    }

    /// Syncs public shelves from Goodreads RSS into the local `book` table,
    /// preserving any CMS-owned written `review`, `is_favorite`, `is_bookmarked`, and `sort_order`.
    pub async fn sync_goodreads(
        &self,
        profile_url_override: Option<String>,
    ) -> Result<GoodreadsSyncResult, AppError> {
        let client = self
            .goodreads
            .as_ref()
            .ok_or_else(|| AppError::internal("Goodreads client is not configured"))?;

        let mut settings = self.repository.get_settings().await.unwrap_or_default();
        if let Some(override_url) = profile_url_override {
            let trimmed = override_url.trim().to_owned();
            if !trimmed.is_empty() {
                settings.goodreads_profile_url = trimmed;
            }
        }
        if settings.goodreads_profile_url.trim().is_empty() {
            return Err(AppError::InvalidInput(
                "Add a public Goodreads profile URL before syncing".to_owned(),
            ));
        }

        let entries = client
            .fetch_shelf_books(&settings.goodreads_profile_url)
            .await?;

        let now = Utc::now();
        let mut created = 0usize;
        let mut updated = 0usize;

        for entry in entries {
            let existing = self
                .repository
                .find_by_goodreads_id(&entry.goodreads_book_id)
                .await?;

            if let Some(mut book) = existing {
                book.title = entry.title;
                if !entry.author.is_empty() {
                    book.author = entry.author;
                }
                if entry.isbn.is_some() {
                    book.isbn = entry.isbn;
                }
                if !entry.cover_url.is_empty() {
                    book.cover_url = entry.cover_url;
                }
                if !entry.goodreads_url.is_empty() {
                    book.goodreads_url = entry.goodreads_url;
                }
                book.shelf = normalize_shelf(&entry.shelf)?;
                if entry.rating.is_some() {
                    book.rating = entry.rating;
                }
                if entry.read_at.is_some() {
                    book.read_at = entry.read_at;
                }
                book.goodreads_review = entry.goodreads_review;
                if entry.is_favorite_shelf {
                    book.is_favorite = true;
                }
                book.updated_at = now;
                self.repository.save(&mut book).await?;
                updated += 1;
            } else {
                let is_currently_reading = entry.shelf == "currently-reading";
                let mut book = Book {
                    id: Uuid::new_v4(),
                    goodreads_book_id: Some(entry.goodreads_book_id),
                    title: entry.title,
                    author: entry.author,
                    isbn: entry.isbn,
                    cover_url: entry.cover_url,
                    goodreads_url: entry.goodreads_url,
                    shelf: normalize_shelf(&entry.shelf)?,
                    rating: entry.rating,
                    read_at: entry.read_at,
                    goodreads_review: entry.goodreads_review,
                    review: String::new(),
                    is_favorite: entry.is_favorite_shelf,
                    // Automatically surface currently-reading & favorited books on the home shelf.
                    is_bookmarked: is_currently_reading || entry.is_favorite_shelf,
                    sort_order: 0,
                    created_at: now,
                    updated_at: now,
                };
                self.repository.save(&mut book).await?;
                created += 1;
            }
        }

        settings.goodreads_last_synced_at = Some(now);
        self.repository.save_settings(&settings).await?;

        Ok(GoodreadsSyncResult {
            synced: created + updated,
            created,
            updated,
            settings,
        })
    }
}

fn validate_rating(rating: Option<i16>) -> Result<(), AppError> {
    if let Some(value) = rating
        && !(1..=5).contains(&value)
    {
        return Err(AppError::InvalidInput(
            "Rating must be between 1 and 5".to_owned(),
        ));
    }
    Ok(())
}

fn normalize_shelf(raw: &str) -> Result<String, AppError> {
    let normalized = raw.trim().to_ascii_lowercase();
    if normalized.is_empty() {
        return Ok("read".to_owned());
    }
    match normalized.as_str() {
        "read" | "currently-reading" | "to-read" => Ok(normalized),
        _ => Err(AppError::InvalidInput(
            "Shelf must be one of: read, currently-reading, to-read".to_owned(),
        )),
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use async_trait::async_trait;

    use super::*;
    use crate::core::book::GoodreadsBookEntry;

    #[derive(Default)]
    struct MemoryBookRepo {
        books: Mutex<Vec<Book>>,
        settings: Mutex<ReadsSettings>,
    }

    #[async_trait]
    impl BookRepository for MemoryBookRepo {
        async fn find_by_id(&self, id: Uuid) -> Result<Book, AppError> {
            self.books
                .lock()
                .map_err(|_| AppError::internal("lock"))?
                .iter()
                .find(|b| b.id == id)
                .cloned()
                .ok_or(AppError::NotFound)
        }

        async fn find_by_goodreads_id(&self, gid: &str) -> Result<Option<Book>, AppError> {
            Ok(self
                .books
                .lock()
                .map_err(|_| AppError::internal("lock"))?
                .iter()
                .find(|b| b.goodreads_book_id.as_deref() == Some(gid))
                .cloned())
        }

        async fn list(&self, _options: BookListOptions) -> Result<(Vec<Book>, i64), AppError> {
            let books = self
                .books
                .lock()
                .map_err(|_| AppError::internal("lock"))?
                .clone();
            let total = books.len() as i64;
            Ok((books, total))
        }

        async fn save(&self, book: &mut Book) -> Result<(), AppError> {
            let mut guard = self.books.lock().map_err(|_| AppError::internal("lock"))?;
            if let Some(pos) = guard.iter().position(|b| b.id == book.id) {
                guard[pos] = book.clone();
            } else {
                guard.push(book.clone());
            }
            Ok(())
        }

        async fn delete(&self, id: Uuid) -> Result<(), AppError> {
            let mut guard = self.books.lock().map_err(|_| AppError::internal("lock"))?;
            let before = guard.len();
            guard.retain(|b| b.id != id);
            if guard.len() == before {
                Err(AppError::NotFound)
            } else {
                Ok(())
            }
        }

        async fn get_settings(&self) -> Result<ReadsSettings, AppError> {
            Ok(self
                .settings
                .lock()
                .map_err(|_| AppError::internal("lock"))?
                .clone())
        }

        async fn save_settings(&self, settings: &ReadsSettings) -> Result<(), AppError> {
            *self
                .settings
                .lock()
                .map_err(|_| AppError::internal("lock"))? = settings.clone();
            Ok(())
        }
    }

    struct StubFeed {
        entries: Vec<GoodreadsBookEntry>,
    }

    #[async_trait]
    impl GoodreadsFeedClient for StubFeed {
        async fn fetch_shelf_books(
            &self,
            _profile_url: &str,
        ) -> Result<Vec<GoodreadsBookEntry>, AppError> {
            Ok(self.entries.clone())
        }
    }

    #[tokio::test]
    async fn sync_preserves_cms_written_review_and_bookmark_flag() {
        let repo = Arc::new(MemoryBookRepo::default());
        let feed = Arc::new(StubFeed {
            entries: vec![GoodreadsBookEntry {
                goodreads_book_id: "42".to_owned(),
                title: "Dune".to_owned(),
                author: "Frank Herbert".to_owned(),
                isbn: None,
                cover_url: "https://example.com/dune.jpg".to_owned(),
                goodreads_url: "https://www.goodreads.com/book/show/42".to_owned(),
                shelf: "read".to_owned(),
                rating: Some(5),
                read_at: None,
                goodreads_review: "Synced note".to_owned(),
                is_favorite_shelf: true,
            }],
        });
        let service = BookService::new(repo.clone()).with_goodreads(feed);

        let first = service
            .sync_goodreads(Some("https://www.goodreads.com/user/show/1-test".to_owned()))
            .await
            .ok();
        assert!(matches!(first, Some(r) if r.created == 1 && r.updated == 0));

        let listed = service.list(BookListOptions::default()).await.ok();
        let book_id = listed.and_then(|l| l.books.first().map(|b| b.id));
        assert!(book_id.is_some());
        if let Some(id) = book_id {
            let _ = service
                .update(
                    id,
                    BookUpdateRequest {
                        review: Some("My rich personal markdown review.".to_owned()),
                        is_bookmarked: Some(false),
                        ..Default::default()
                    },
                )
                .await;

            // Second sync must NOT overwrite our CMS review or bookmark toggle.
            let second = service.sync_goodreads(None).await.ok();
            assert!(matches!(second, Some(r) if r.created == 0 && r.updated == 1));
            let after = service.get_by_id(id).await.ok();
            assert_eq!(
                after.as_ref().map(|b| b.review.as_str()),
                Some("My rich personal markdown review.")
            );
            assert_eq!(after.as_ref().map(|b| b.is_bookmarked), Some(false));
        }
    }
}

