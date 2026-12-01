use async_trait::async_trait;
use diesel::{
    BoolExpressionMethods, ExpressionMethods, OptionalExtension, QueryDsl, SelectableHelper,
    dsl::count_star,
};
use diesel_async::RunQueryDsl;
use pgvector::{Vector, VectorExpressionMethods};
use serde_json::Value;
use uuid::Uuid;

use crate::{
    core::{
        article::ArticleRepository,
        source::{
            source_url_key, ArticleLookupPort, MetaData, Source, SourceListOptions,
            SourceRepository, SourceWithArticle,
        },
    },
    database::{
        models::source::{NewSourceRow, SourceChangeset, SourceRow},
        pool::PgPool,
        repository::article::DieselArticleRepository,
    },
    error::AppError,
    schema::{article, article_source, article_source_link},
};

#[derive(Clone)]
pub struct DieselSourceRepository {
    pool: PgPool,
}

#[async_trait]
impl ArticleLookupPort for DieselArticleRepository {
    async fn ensure_exists(&self, article_id: Uuid) -> Result<(), AppError> {
        ArticleRepository::find_by_id(self, article_id)
            .await
            .map(|_| ())
    }
}

impl DieselSourceRepository {
    pub fn new(pool: PgPool) -> Self {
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
impl SourceRepository for DieselSourceRepository {
    async fn find_by_id(&self, id: Uuid) -> Result<Source, AppError> {
        let mut connection = self.connection().await?;
        let row = article_source::table
            .find(id)
            .select(SourceRow::as_select())
            .first(&mut connection)
            .await
            .optional()
            .map_err(AppError::database)?
            .ok_or(AppError::NotFound)?;
        let article_id = article_source_link::table
            .filter(article_source_link::source_id.eq(id))
            .select(article_source_link::article_id)
            .first(&mut connection)
            .await
            .optional()
            .map_err(AppError::database)?
            .unwrap_or_else(Uuid::nil);
        Ok(source_from(row, article_id))
    }

    async fn find_by_url_key(&self, url_key: &str) -> Result<Option<Source>, AppError> {
        let mut connection = self.connection().await?;
        let row = article_source::table
            .filter(article_source::url_key.eq(url_key))
            .select(SourceRow::as_select())
            .first(&mut connection)
            .await
            .optional()
            .map_err(AppError::database)?;
        Ok(row.map(|row| source_from(row, Uuid::nil())))
    }

    async fn find_by_article_id(&self, article_id: Uuid) -> Result<Vec<Source>, AppError> {
        let mut connection = self.connection().await?;
        article_source::table
            .inner_join(article_source_link::table)
            .filter(article_source_link::article_id.eq(article_id))
            .order(article_source_link::created_at.desc())
            .select(SourceRow::as_select())
            .load(&mut connection)
            .await
            .map(|rows: Vec<SourceRow>| {
                rows.into_iter()
                    .map(|row| source_from(row, article_id))
                    .collect()
            })
            .map_err(AppError::database)
    }

    async fn link(&self, article_id: Uuid, source_id: Uuid) -> Result<(), AppError> {
        let mut connection = self.connection().await?;
        diesel::insert_into(article_source_link::table)
            .values((
                article_source_link::article_id.eq(article_id),
                article_source_link::source_id.eq(source_id),
                article_source_link::created_at.eq(chrono::Utc::now()),
            ))
            .on_conflict_do_nothing()
            .execute(&mut connection)
            .await
            .map(|_| ())
            .map_err(AppError::database)
    }

    async fn unlink(&self, article_id: Uuid, source_id: Uuid) -> Result<(), AppError> {
        let mut connection = self.connection().await?;
        match diesel::delete(
            article_source_link::table.filter(
                article_source_link::article_id
                    .eq(article_id)
                    .and(article_source_link::source_id.eq(source_id)),
            ),
        )
        .execute(&mut connection)
        .await
        .map_err(AppError::database)?
        {
            0 => Err(AppError::NotFound),
            _ => Ok(()),
        }
    }

    async fn usage_count(&self, source_id: Uuid) -> Result<i64, AppError> {
        let mut connection = self.connection().await?;
        article_source_link::table
            .filter(article_source_link::source_id.eq(source_id))
            .select(count_star())
            .first(&mut connection)
            .await
            .map_err(AppError::database)
    }

    async fn list(
        &self,
        options: SourceListOptions,
    ) -> Result<(Vec<SourceWithArticle>, i64), AppError> {
        let page = options.page.max(1);
        let per_page = if !(1..=100).contains(&options.per_page) {
            20
        } else {
            options.per_page
        };
        let mut connection = self.connection().await?;
        let total = article_source::table
            .select(count_star())
            .first(&mut connection)
            .await
            .map_err(AppError::database)?;
        let rows = article_source::table
            .order(article_source::created_at.desc())
            .offset((page - 1) * per_page)
            .limit(per_page)
            .select(SourceRow::as_select())
            .load::<SourceRow>(&mut connection)
            .await
            .map_err(AppError::database)?;
        let mut result = Vec::with_capacity(rows.len());
        for row in rows {
            let linked_ids = article_source_link::table
                .filter(article_source_link::source_id.eq(row.id))
                .select(article_source_link::article_id)
                .load::<Uuid>(&mut connection)
                .await
                .map_err(AppError::database)?;
            let mut titles = Vec::new();
            let mut article_id = Uuid::nil();
            let mut article_slug = String::new();
            for linked_id in linked_ids {
                let article_row = article::table
                    .find(linked_id)
                    .select((article::draft_title, article::slug))
                    .first::<(Option<String>, String)>(&mut connection)
                    .await
                    .optional()
                    .map_err(AppError::database)?;
                let Some((title, slug)) = article_row else {
                    continue;
                };
                if article_id.is_nil() {
                    article_id = linked_id;
                    article_slug = slug;
                }
                if let Some(title) = title.filter(|title| !title.is_empty()) {
                    titles.push(title);
                }
            }
            let article_title = titles.join(", ");
            result.push(SourceWithArticle {
                source: source_from(row, article_id),
                article_title,
                article_slug,
            });
        }
        Ok((result, total))
    }

    async fn save(&self, source: &mut Source) -> Result<(), AppError> {
        if source.id.is_nil() {
            source.id = Uuid::new_v4();
        }
        let mut connection = self.connection().await?;
        diesel::insert_into(article_source::table)
            .values(new_row(source))
            .execute(&mut connection)
            .await
            .map_err(AppError::database)?;
        if !source.article_id.is_nil() {
            diesel::insert_into(article_source_link::table)
                .values((
                    article_source_link::article_id.eq(source.article_id),
                    article_source_link::source_id.eq(source.id),
                    article_source_link::created_at.eq(chrono::Utc::now()),
                ))
                .on_conflict_do_nothing()
                .execute(&mut connection)
                .await
                .map_err(AppError::database)?;
        }
        Ok(())
    }

    async fn update(&self, source: &Source) -> Result<(), AppError> {
        let mut connection = self.connection().await?;
        let affected = diesel::update(article_source::table.find(source.id))
            .set(changeset(source))
            .execute(&mut connection)
            .await
            .map_err(AppError::database)?;
        if affected == 0 {
            diesel::insert_into(article_source::table)
                .values(new_row(source))
                .execute(&mut connection)
                .await
                .map_err(AppError::database)?;
        }
        Ok(())
    }

    async fn delete(&self, id: Uuid) -> Result<(), AppError> {
        let mut connection = self.connection().await?;
        match diesel::delete(article_source::table.find(id))
            .execute(&mut connection)
            .await
            .map_err(AppError::database)?
        {
            0 => Err(AppError::NotFound),
            _ => Ok(()),
        }
    }

    async fn search_similar(
        &self,
        article_id: Uuid,
        embedding: &[f32],
        limit: i64,
    ) -> Result<Vec<Source>, AppError> {
        let mut connection = self.connection().await?;
        let mut query = article_source::table
            .inner_join(article_source_link::table)
            .filter(article_source_link::article_id.eq(article_id))
            .filter(article_source::embedding.is_not_null())
            .order(article_source::embedding.l2_distance(Vector::from(embedding.to_vec())))
            .into_boxed();
        if limit >= 0 {
            query = query.limit(limit);
        }
        query
            .select(SourceRow::as_select())
            .load(&mut connection)
            .await
            .map(|rows: Vec<SourceRow>| {
                rows.into_iter()
                    .map(|row| source_from(row, article_id))
                    .collect()
            })
            .map_err(AppError::database)
    }
}

fn source_from(row: SourceRow, article_id: Uuid) -> Source {
    Source {
        id: row.id,
        article_id,
        title: row.title.unwrap_or_default(),
        content: row.content,
        url: row.url.unwrap_or_default(),
        source_type: row.source_type.unwrap_or_default(),
        embedding: row.embedding.map(|value| value.to_vec()),
        meta_data: row.meta_data.and_then(metadata),
        created_at: row.created_at,
    }
}

fn new_row(source: &Source) -> NewSourceRow {
    NewSourceRow {
        id: source.id,
        title: Some(source.title.clone()),
        content: source.content.clone(),
        url: Some(source.url.clone()),
        source_type: Some(source.source_type.clone()),
        embedding: source.embedding.clone().map(Vector::from),
        meta_data: metadata_value(source.meta_data.as_ref()),
        created_at: source.created_at.unwrap_or_else(chrono::Utc::now),
        url_key: source_url_key(&source.url),
    }
}

fn changeset(source: &Source) -> SourceChangeset {
    SourceChangeset {
        title: Some(source.title.clone()),
        content: source.content.clone(),
        url: Some(source.url.clone()),
        source_type: Some(source.source_type.clone()),
        embedding: source.embedding.clone().map(Vector::from),
        meta_data: source
            .meta_data
            .as_ref()
            .map(|value| metadata_value(Some(value))),
        url_key: source_url_key(&source.url),
    }
}

fn metadata(value: Value) -> Option<MetaData> {
    match value {
        Value::Object(map) => Some(map.into_iter().collect()),
        _ => None,
    }
}

fn metadata_value(value: Option<&MetaData>) -> Value {
    Value::Object(
        value
            .map(|map| map.clone().into_iter().collect())
            .unwrap_or_default(),
    )
}
