use chrono::NaiveDate;
use diesel::{
    sql_types::{BigInt, Bool, Date, Double, Integer, Nullable, Text, Timestamptz, Uuid as SqlUuid},
    QueryableByName,
};
use diesel_async::RunQueryDsl;
use uuid::Uuid;

use crate::{database::pool::PgPool, error::AppError};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PopularArticleRow {
    pub id: Uuid,
    pub slug: String,
    pub title: String,
    pub views: i64,
    pub first_party: i64,
    pub google_analytics: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ArticleViewTotal {
    pub article_id: Uuid,
    pub views: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ActivityRow {
    pub seen_at: chrono::DateTime<chrono::Utc>,
    pub path: String,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    pub place: Option<String>,
    pub title: Option<String>,
    pub live: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct VisitorPlaceRow {
    pub latitude: f64,
    pub longitude: f64,
    pub place: String,
    pub visitors: i64,
    pub last_seen: chrono::DateTime<chrono::Utc>,
    pub live: bool,
}

#[derive(Clone)]
pub struct DieselStatsRepository {
    pool: PgPool,
}

impl DieselStatsRepository {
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

    pub async fn touch_visitor(
        &self,
        id: Uuid,
        path: &str,
        place: Option<(f64, f64, &str)>,
    ) -> Result<(), AppError> {
        let mut connection = self.connection().await?;
        let (latitude, longitude, name) = match place {
            Some((latitude, longitude, name)) => (Some(latitude), Some(longitude), Some(name)),
            None => (None, None, None),
        };
        diesel::sql_query(
            r#"
            INSERT INTO visitor (id, first_seen, last_seen, last_path, latitude, longitude, place)
            VALUES ($1, NOW(), NOW(), $2, $3, $4, $5)
            ON CONFLICT (id) DO UPDATE
            SET last_seen = NOW(),
                last_path = EXCLUDED.last_path,
                latitude = COALESCE(EXCLUDED.latitude, visitor.latitude),
                longitude = COALESCE(EXCLUDED.longitude, visitor.longitude),
                place = COALESCE(EXCLUDED.place, visitor.place)
            "#,
        )
        .bind::<SqlUuid, _>(id)
        .bind::<Text, _>(path)
        .bind::<Nullable<Double>, _>(latitude)
        .bind::<Nullable<Double>, _>(longitude)
        .bind::<Nullable<Text>, _>(name)
        .execute(&mut connection)
        .await
        .map(|_| ())
        .map_err(AppError::database)
    }

    pub async fn places(&self) -> Result<Vec<VisitorPlaceRow>, AppError> {
        let mut connection = self.connection().await?;
        let rows = diesel::sql_query(
            r#"
            SELECT
                latitude,
                longitude,
                place,
                COUNT(*)::bigint AS visitors,
                MAX(last_seen) AS last_seen,
                BOOL_OR(last_seen > NOW() - INTERVAL '15 minutes') AS live
            FROM visitor
            WHERE latitude IS NOT NULL AND longitude IS NOT NULL AND place IS NOT NULL
            GROUP BY latitude, longitude, place
            ORDER BY MAX(last_seen) DESC
            LIMIT 80
            "#,
        )
        .load::<PlaceQuery>(&mut connection)
        .await
        .map_err(AppError::database)?;
        Ok(rows
            .into_iter()
            .map(|row| VisitorPlaceRow {
                latitude: row.latitude,
                longitude: row.longitude,
                place: row.place,
                visitors: row.visitors,
                last_seen: row.last_seen,
                live: row.live,
            })
            .collect())
    }

    pub async fn record_event(
        &self,
        visitor_id: Uuid,
        path: &str,
        place: Option<(f64, f64, &str)>,
        article_key: Option<&str>,
    ) -> Result<(), AppError> {
        let mut connection = self.connection().await?;
        let (latitude, longitude, name) = match place {
            Some((latitude, longitude, name)) => (Some(latitude), Some(longitude), Some(name)),
            None => (None, None, None),
        };
        let article_id = article_key.and_then(|key| Uuid::parse_str(key).ok());
        diesel::sql_query(
            r#"
            INSERT INTO reader_event (visitor_id, seen_at, path, latitude, longitude, place, title)
            SELECT $1, NOW(), $2, $3, $4, $5, (
                SELECT COALESCE(NULLIF(published_title, ''), NULLIF(draft_title, ''))
                FROM article
                WHERE ($6::uuid IS NOT NULL AND id = $6::uuid)
                   OR ($7 <> '' AND slug = $7)
                LIMIT 1
            )
            "#,
        )
        .bind::<SqlUuid, _>(visitor_id)
        .bind::<Text, _>(path)
        .bind::<Nullable<Double>, _>(latitude)
        .bind::<Nullable<Double>, _>(longitude)
        .bind::<Nullable<Text>, _>(name)
        .bind::<Nullable<SqlUuid>, _>(article_id)
        .bind::<Text, _>(article_key.unwrap_or(""))
        .execute(&mut connection)
        .await
        .map(|_| ())
        .map_err(AppError::database)
    }

    pub async fn activity(&self) -> Result<(i64, i64, Vec<ActivityRow>), AppError> {
        let mut connection = self.connection().await?;
        let counts = diesel::sql_query(
            r#"
            SELECT
                COUNT(DISTINCT visitor_id) FILTER (WHERE seen_at > NOW() - INTERVAL '15 minutes')::bigint AS active,
                COUNT(*) FILTER (WHERE seen_at >= date_trunc('day', NOW()))::bigint AS opened_today
            FROM reader_event
            "#,
        )
        .get_result::<ActivityCount>(&mut connection)
        .await
        .map_err(AppError::database)?;
        let rows = diesel::sql_query(
            r#"
            SELECT seen_at, path, latitude, longitude, place, title,
                   (seen_at > NOW() - INTERVAL '15 minutes') AS live
            FROM reader_event
            ORDER BY seen_at DESC
            LIMIT 40
            "#,
        )
        .load::<ActivityQuery>(&mut connection)
        .await
        .map_err(AppError::database)?;
        Ok((
            counts.active,
            counts.opened_today,
            rows.into_iter()
                .map(|row| ActivityRow {
                    seen_at: row.seen_at,
                    path: row.path,
                    latitude: row.latitude,
                    longitude: row.longitude,
                    place: row.place,
                    title: row.title,
                    live: row.live,
                })
                .collect(),
        ))
    }

    pub async fn increment_article(&self, key: &str) -> Result<bool, AppError> {
        let mut connection = self.connection().await?;
        let id = Uuid::parse_str(key).ok();
        let affected = diesel::sql_query(
            r#"
            INSERT INTO article_view_day (article_id, day, source, views)
            SELECT id, CURRENT_DATE, 'first_party', 1
            FROM article
            WHERE ($2::uuid IS NOT NULL AND id = $2::uuid)
               OR ($2::uuid IS NULL AND slug = $1)
            ON CONFLICT (article_id, day, source)
            DO UPDATE SET views = article_view_day.views + 1
            "#,
        )
        .bind::<Text, _>(key)
        .bind::<Nullable<SqlUuid>, _>(id)
        .execute(&mut connection)
        .await
        .map_err(AppError::database)?;
        Ok(affected > 0)
    }

    pub async fn upsert_analytics(
        &self,
        slug: &str,
        day: NaiveDate,
        views: i32,
    ) -> Result<bool, AppError> {
        let mut connection = self.connection().await?;
        let affected = diesel::sql_query(
            r#"
            INSERT INTO article_view_day (article_id, day, source, views)
            SELECT id, $2, 'google_analytics', $3
            FROM article
            WHERE slug = $1
            ON CONFLICT (article_id, day, source)
            DO UPDATE SET views = EXCLUDED.views
            "#,
        )
        .bind::<Text, _>(slug)
        .bind::<Date, _>(day)
        .bind::<Integer, _>(views)
        .execute(&mut connection)
        .await
        .map_err(AppError::database)?;
        Ok(affected > 0)
    }

    pub async fn totals(&self) -> Result<(i64, i64), AppError> {
        let mut connection = self.connection().await?;
        let row = diesel::sql_query(
            r#"
            SELECT
                (SELECT COUNT(*)::bigint FROM visitor) AS visitors,
                (SELECT COALESCE(SUM(views), 0)::bigint FROM article_view_day) AS views
            "#,
        )
        .get_result::<TotalsRow>(&mut connection)
        .await
        .map_err(AppError::database)?;
        Ok((row.visitors, row.views))
    }

    pub async fn popular(&self, limit: i64) -> Result<Vec<PopularArticleRow>, AppError> {
        let mut connection = self.connection().await?;
        let rows = diesel::sql_query(
            r#"
            SELECT
                a.id,
                a.slug::text AS slug,
                COALESCE(a.published_title, a.draft_title, '') AS title,
                COALESCE(SUM(v.views), 0)::bigint AS views,
                COALESCE(SUM(v.views) FILTER (WHERE v.source = 'first_party'), 0)::bigint AS first_party,
                COALESCE(SUM(v.views) FILTER (WHERE v.source = 'google_analytics'), 0)::bigint AS google_analytics
            FROM article a
            LEFT JOIN article_view_day v ON v.article_id = a.id
            GROUP BY a.id
            ORDER BY views DESC, a.published_at DESC NULLS LAST, a.updated_at DESC NULLS LAST
            LIMIT $1
            "#,
        )
        .bind::<BigInt, _>(limit)
        .load::<PopularRow>(&mut connection)
        .await
        .map_err(AppError::database)?;
        Ok(rows
            .into_iter()
            .map(|row| PopularArticleRow {
                id: row.id,
                slug: row.slug,
                title: row.title,
                views: row.views,
                first_party: row.first_party,
                google_analytics: row.google_analytics,
            })
            .collect())
    }

    pub async fn view_totals(&self) -> Result<Vec<ArticleViewTotal>, AppError> {
        let mut connection = self.connection().await?;
        let rows = diesel::sql_query(
            r#"
            SELECT article_id, SUM(views)::bigint AS views
            FROM article_view_day
            GROUP BY article_id
            "#,
        )
        .load::<ViewTotalRow>(&mut connection)
        .await
        .map_err(AppError::database)?;
        Ok(rows
            .into_iter()
            .map(|row| ArticleViewTotal {
                article_id: row.article_id,
                views: row.views,
            })
            .collect())
    }
}

#[derive(QueryableByName)]
struct ActivityCount {
    #[diesel(sql_type = BigInt)]
    active: i64,
    #[diesel(sql_type = BigInt)]
    opened_today: i64,
}

#[derive(QueryableByName)]
struct ActivityQuery {
    #[diesel(sql_type = Timestamptz)]
    seen_at: chrono::DateTime<chrono::Utc>,
    #[diesel(sql_type = Text)]
    path: String,
    #[diesel(sql_type = Nullable<Double>)]
    latitude: Option<f64>,
    #[diesel(sql_type = Nullable<Double>)]
    longitude: Option<f64>,
    #[diesel(sql_type = Nullable<Text>)]
    place: Option<String>,
    #[diesel(sql_type = Nullable<Text>)]
    title: Option<String>,
    #[diesel(sql_type = Bool)]
    live: bool,
}

#[derive(QueryableByName)]
struct PlaceQuery {
    #[diesel(sql_type = Double)]
    latitude: f64,
    #[diesel(sql_type = Double)]
    longitude: f64,
    #[diesel(sql_type = Text)]
    place: String,
    #[diesel(sql_type = BigInt)]
    visitors: i64,
    #[diesel(sql_type = Timestamptz)]
    last_seen: chrono::DateTime<chrono::Utc>,
    #[diesel(sql_type = Bool)]
    live: bool,
}

#[derive(QueryableByName)]
struct TotalsRow {
    #[diesel(sql_type = BigInt)]
    visitors: i64,
    #[diesel(sql_type = BigInt)]
    views: i64,
}

#[derive(QueryableByName)]
struct PopularRow {
    #[diesel(sql_type = SqlUuid)]
    id: Uuid,
    #[diesel(sql_type = Text)]
    slug: String,
    #[diesel(sql_type = Text)]
    title: String,
    #[diesel(sql_type = BigInt)]
    views: i64,
    #[diesel(sql_type = BigInt)]
    first_party: i64,
    #[diesel(sql_type = BigInt)]
    google_analytics: i64,
}

#[derive(QueryableByName)]
struct ViewTotalRow {
    #[diesel(sql_type = SqlUuid)]
    article_id: Uuid,
    #[diesel(sql_type = BigInt)]
    views: i64,
}
