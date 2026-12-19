use async_trait::async_trait;
use chrono::Utc;
use diesel::{
    ExpressionMethods, OptionalExtension, QueryDsl, SelectableHelper,
    dsl::count_star,
    result::{DatabaseErrorKind, Error as DieselError},
};
use diesel_async::RunQueryDsl;
use uuid::Uuid;

use crate::{
    core::book::{Book, BookListOptions, BookRepository, ReadsSettings},
    database::{
        models::book::{BookRow, NewBookRow, NewReadsSettingsRow, ReadsSettingsRow},
        pool::PgPool,
    },
    error::AppError,
    schema::{book, reads_settings},
};

#[derive(Clone)]
pub struct DieselBookRepository {
    pool: PgPool,
}

impl DieselBookRepository {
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
impl BookRepository for DieselBookRepository {
    async fn find_by_id(&self, id: Uuid) -> Result<Book, AppError> {
        let mut connection = self.connection().await?;
        book::table
            .find(id)
            .select(BookRow::as_select())
            .first::<BookRow>(&mut connection)
            .await
            .optional()
            .map_err(map_diesel_error)?
            .map(Book::from)
            .ok_or(AppError::NotFound)
    }

    async fn find_by_goodreads_id(&self, goodreads_book_id: &str) -> Result<Option<Book>, AppError> {
        let mut connection = self.connection().await?;
        book::table
            .filter(book::goodreads_book_id.eq(goodreads_book_id))
            .select(BookRow::as_select())
            .first::<BookRow>(&mut connection)
            .await
            .optional()
            .map_err(map_diesel_error)
            .map(|row| row.map(Book::from))
    }

    async fn list(&self, options: BookListOptions) -> Result<(Vec<Book>, i64), AppError> {
        let offset = options
            .page
            .saturating_sub(1)
            .saturating_mul(options.per_page);
        let mut connection = self.connection().await?;

        let mut count_query = book::table.into_boxed();
        if let Some(ref shelf) = options.shelf {
            count_query = count_query.filter(book::shelf.eq(shelf));
        }
        if options.favorite_only {
            count_query = count_query.filter(book::is_favorite.eq(true));
        }
        if options.bookmarked_only {
            count_query = count_query.filter(book::is_bookmarked.eq(true));
        }
        let total = count_query
            .select(count_star())
            .first::<i64>(&mut connection)
            .await
            .map_err(map_diesel_error)?;

        let mut query = book::table.into_boxed();
        if let Some(ref shelf) = options.shelf {
            query = query.filter(book::shelf.eq(shelf));
        }
        if options.favorite_only {
            query = query.filter(book::is_favorite.eq(true));
        }
        if options.bookmarked_only {
            query = query.filter(book::is_bookmarked.eq(true));
        }

        let rows = query
            .order((
                book::sort_order.asc(),
                book::is_favorite.desc(),
                book::read_at.desc(),
                book::created_at.desc(),
            ))
            .offset(offset)
            .limit(options.per_page)
            .select(BookRow::as_select())
            .load::<BookRow>(&mut connection)
            .await
            .map_err(map_diesel_error)?;

        Ok((rows.into_iter().map(Book::from).collect(), total))
    }

    async fn save(&self, value: &mut Book) -> Result<(), AppError> {
        if value.id.is_nil() {
            value.id = Uuid::new_v4();
        }
        let now = Utc::now();
        value.updated_at = now;
        let mut connection = self.connection().await?;

        let exists = book::table
            .find(value.id)
            .select(book::id)
            .first::<Uuid>(&mut connection)
            .await
            .optional()
            .map_err(map_diesel_error)?
            .is_some();

        if exists {
            let row = diesel::update(book::table.find(value.id))
                .set((
                    book::goodreads_book_id.eq(value.goodreads_book_id.as_deref()),
                    book::title.eq(&value.title),
                    book::author.eq(&value.author),
                    book::isbn.eq(value.isbn.as_deref()),
                    book::cover_url.eq(&value.cover_url),
                    book::goodreads_url.eq(&value.goodreads_url),
                    book::shelf.eq(&value.shelf),
                    book::rating.eq(value.rating),
                    book::read_at.eq(value.read_at),
                    book::goodreads_review.eq(&value.goodreads_review),
                    book::review.eq(&value.review),
                    book::is_favorite.eq(value.is_favorite),
                    book::is_bookmarked.eq(value.is_bookmarked),
                    book::sort_order.eq(value.sort_order),
                    book::updated_at.eq(now),
                ))
                .returning(BookRow::as_select())
                .get_result::<BookRow>(&mut connection)
                .await
                .map_err(map_diesel_error)?;
            *value = Book::from(row);
        } else {
            let row = diesel::insert_into(book::table)
                .values(NewBookRow {
                    id: value.id,
                    goodreads_book_id: value.goodreads_book_id.as_deref(),
                    title: &value.title,
                    author: &value.author,
                    isbn: value.isbn.as_deref(),
                    cover_url: &value.cover_url,
                    goodreads_url: &value.goodreads_url,
                    shelf: &value.shelf,
                    rating: value.rating,
                    read_at: value.read_at,
                    goodreads_review: &value.goodreads_review,
                    review: &value.review,
                    is_favorite: value.is_favorite,
                    is_bookmarked: value.is_bookmarked,
                    sort_order: value.sort_order,
                    created_at: value.created_at,
                    updated_at: now,
                })
                .returning(BookRow::as_select())
                .get_result::<BookRow>(&mut connection)
                .await
                .map_err(map_diesel_error)?;
            *value = Book::from(row);
        }
        Ok(())
    }

    async fn delete(&self, id: Uuid) -> Result<(), AppError> {
        let mut connection = self.connection().await?;
        let deleted = diesel::delete(book::table.find(id))
            .execute(&mut connection)
            .await
            .map_err(map_diesel_error)?;
        if deleted == 0 {
            Err(AppError::NotFound)
        } else {
            Ok(())
        }
    }

    async fn get_settings(&self) -> Result<ReadsSettings, AppError> {
        let mut connection = self.connection().await?;
        reads_settings::table
            .find(1)
            .select(ReadsSettingsRow::as_select())
            .first::<ReadsSettingsRow>(&mut connection)
            .await
            .optional()
            .map_err(map_diesel_error)
            .map(|row| row.map(ReadsSettings::from).unwrap_or_default())
    }

    async fn save_settings(&self, settings: &ReadsSettings) -> Result<(), AppError> {
        let now = Utc::now();
        let mut connection = self.connection().await?;
        diesel::insert_into(reads_settings::table)
            .values(NewReadsSettingsRow {
                id: 1,
                goodreads_profile_url: &settings.goodreads_profile_url,
                goodreads_last_synced_at: settings.goodreads_last_synced_at,
                updated_at: now,
            })
            .on_conflict(reads_settings::id)
            .do_update()
            .set((
                reads_settings::goodreads_profile_url.eq(&settings.goodreads_profile_url),
                reads_settings::goodreads_last_synced_at.eq(settings.goodreads_last_synced_at),
                reads_settings::updated_at.eq(now),
            ))
            .execute(&mut connection)
            .await
            .map(|_| ())
            .map_err(map_diesel_error)
    }
}

fn map_diesel_error(error: DieselError) -> AppError {
    match error {
        DieselError::NotFound => AppError::NotFound,
        DieselError::DatabaseError(DatabaseErrorKind::UniqueViolation, _) => {
            AppError::Conflict("resource already exists".to_owned())
        }
        other => AppError::database(other),
    }
}
