use chrono::NaiveDate;
use diesel::{
    QueryableByName,
    sql_types::{
        BigInt, Bool, Date, Double, Integer, Nullable, Text, Timestamptz, Uuid as SqlUuid,
    },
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

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BoardSummary {
    pub active: i64,
    pub opens_today: i64,
    pub opens_yesterday: i64,
    pub readers_today: i64,
    pub readers_yesterday: i64,
    pub new_today: i64,
    pub new_yesterday: i64,
    pub returning_today: i64,
    pub views_today: i64,
    pub views_yesterday: i64,
    pub views_site: i64,
    pub views_analytics: i64,
    pub readers: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TimedCount {
    pub at: chrono::DateTime<chrono::Utc>,
    pub opens: i64,
    pub readers: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DayCount {
    pub day: NaiveDate,
    pub opens: i64,
    pub readers: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PageRank {
    pub label: String,
    pub path: String,
    pub opens: i64,
    pub readers: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ArticleRank {
    pub id: Uuid,
    pub slug: String,
    pub title: String,
    pub views: i64,
    pub views_today: i64,
    pub first_party: i64,
    pub google_analytics: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PlaceRank {
    pub place: String,
    pub latitude: f64,
    pub longitude: f64,
    pub opens: i64,
    pub readers: i64,
    pub live: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NamedCount {
    pub name: String,
    pub opens: i64,
}

#[derive(Debug, Clone)]
pub struct BoardData {
    pub summary: BoardSummary,
    pub hours: Vec<TimedCount>,
    pub days: Vec<DayCount>,
    pub pages: Vec<PageRank>,
    pub articles: Vec<ArticleRank>,
    pub places: Vec<PlaceRank>,
    pub sources: Vec<NamedCount>,
    pub screens: Vec<NamedCount>,
    pub activity: Vec<ActivityRow>,
}

#[derive(Clone)]
pub struct DieselStatsRepository {
    pool: PgPool,
}

/// Shared by the count and the page query. `$1` is an optional UTC date and
/// `$2` is an optional `ILIKE` pattern. `counted_visitor` has no primary key,
/// so this filters the view instead of grouping its columns.
const VISITOR_LIST_FILTER: &str = r#"
($1::date IS NULL OR EXISTS (
    SELECT 1
    FROM counted_event day_event
    WHERE day_event.visitor_id = v.id
      AND (day_event.seen_at AT TIME ZONE 'UTC')::date = $1
))
AND ($2::text IS NULL OR (
    COALESCE(v.place, '') ILIKE $2 ESCAPE '\'
    OR COALESCE(v.last_path, '') ILIKE $2 ESCAPE '\'
    OR v.id::text ILIKE $2 ESCAPE '\'
    OR EXISTS (
        SELECT 1
        FROM counted_event match_event
        WHERE match_event.visitor_id = v.id
          AND (
            match_event.path ILIKE $2 ESCAPE '\'
            OR COALESCE(match_event.title, '') ILIKE $2 ESCAPE '\'
            OR COALESCE(match_event.place, '') ILIKE $2 ESCAPE '\'
          )
    )
))
"#;

fn like_contains(value: &str) -> String {
    let mut pattern = String::from('%');
    for ch in value.chars() {
        if matches!(ch, '\\' | '%' | '_') {
            pattern.push('\\');
        }
        pattern.push(ch);
    }
    pattern.push('%');
    pattern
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

    /// Marks a browser as belonging to a signed-in account. Its visits stay
    /// stored but leave every count.
    pub async fn mark_staff(&self, id: Uuid) -> Result<(), AppError> {
        let mut connection = self.connection().await?;
        diesel::sql_query(
            r#"
            INSERT INTO visitor (id, first_seen, last_seen, staff)
            VALUES ($1, NOW(), NOW(), true)
            ON CONFLICT (id) DO UPDATE SET staff = true
            "#,
        )
        .bind::<SqlUuid, _>(id)
        .execute(&mut connection)
        .await
        .map(|_| ())
        .map_err(AppError::database)
    }

    pub async fn is_staff(&self, id: Uuid) -> Result<bool, AppError> {
        let mut connection = self.connection().await?;
        let row = diesel::sql_query(
            "SELECT EXISTS (SELECT 1 FROM visitor WHERE id = $1 AND staff) AS staff",
        )
        .bind::<SqlUuid, _>(id)
        .get_result::<StaffRow>(&mut connection)
        .await
        .map_err(AppError::database)?;
        Ok(row.staff)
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
            FROM counted_visitor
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
        referrer: Option<&str>,
        screen: Option<&str>,
    ) -> Result<(), AppError> {
        let mut connection = self.connection().await?;
        let (latitude, longitude, name) = match place {
            Some((latitude, longitude, name)) => (Some(latitude), Some(longitude), Some(name)),
            None => (None, None, None),
        };
        let article_id = article_key.and_then(|key| Uuid::parse_str(key).ok());
        diesel::sql_query(
            r#"
            INSERT INTO reader_event (visitor_id, seen_at, path, latitude, longitude, place, title, referrer, screen)
            SELECT $1, NOW(), $2, $3, $4, $5, (
                SELECT COALESCE(NULLIF(published_title, ''), NULLIF(draft_title, ''))
                FROM article
                WHERE ($6::uuid IS NOT NULL AND id = $6::uuid)
                   OR ($7 <> '' AND slug = $7)
                LIMIT 1
            ), NULLIF($8, ''), NULLIF($9, '')
            "#,
        )
        .bind::<SqlUuid, _>(visitor_id)
        .bind::<Text, _>(path)
        .bind::<Nullable<Double>, _>(latitude)
        .bind::<Nullable<Double>, _>(longitude)
        .bind::<Nullable<Text>, _>(name)
        .bind::<Nullable<SqlUuid>, _>(article_id)
        .bind::<Text, _>(article_key.unwrap_or(""))
        .bind::<Text, _>(referrer.unwrap_or(""))
        .bind::<Text, _>(screen.unwrap_or(""))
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
            FROM counted_event
            "#,
        )
        .get_result::<ActivityCount>(&mut connection)
        .await
        .map_err(AppError::database)?;
        let rows = diesel::sql_query(
            r#"
            SELECT seen_at, path, latitude, longitude, place, title,
                   (seen_at > NOW() - INTERVAL '15 minutes') AS live
            FROM counted_event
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

    pub async fn load_board(&self) -> Result<BoardData, AppError> {
        let mut connection = self.connection().await?;
        let summary = diesel::sql_query(
            r#"
            SELECT
                (SELECT COUNT(DISTINCT visitor_id) FROM counted_event WHERE seen_at > NOW() - INTERVAL '15 minutes')::bigint AS active,
                (SELECT COUNT(*) FROM counted_event WHERE seen_at >= date_trunc('day', NOW()))::bigint AS opens_today,
                (SELECT COUNT(*) FROM counted_event WHERE seen_at >= date_trunc('day', NOW()) - INTERVAL '1 day' AND seen_at < date_trunc('day', NOW()))::bigint AS opens_yesterday,
                (SELECT COUNT(DISTINCT visitor_id) FROM counted_event WHERE seen_at >= date_trunc('day', NOW()))::bigint AS readers_today,
                (SELECT COUNT(DISTINCT visitor_id) FROM counted_event WHERE seen_at >= date_trunc('day', NOW()) - INTERVAL '1 day' AND seen_at < date_trunc('day', NOW()))::bigint AS readers_yesterday,
                (SELECT COUNT(*) FROM counted_visitor WHERE first_seen >= date_trunc('day', NOW()))::bigint AS new_today,
                (SELECT COUNT(*) FROM counted_visitor WHERE first_seen >= date_trunc('day', NOW()) - INTERVAL '1 day' AND first_seen < date_trunc('day', NOW()))::bigint AS new_yesterday,
                (SELECT COUNT(DISTINCT e.visitor_id) FROM counted_event e JOIN counted_visitor v ON v.id = e.visitor_id WHERE e.seen_at >= date_trunc('day', NOW()) AND v.first_seen < date_trunc('day', NOW()))::bigint AS returning_today,
                (SELECT COALESCE(SUM(views), 0) FROM article_view_day WHERE day = CURRENT_DATE)::bigint AS views_today,
                (SELECT COALESCE(SUM(views), 0) FROM article_view_day WHERE day = CURRENT_DATE - 1)::bigint AS views_yesterday,
                (SELECT COALESCE(SUM(views), 0) FROM article_view_day WHERE day = CURRENT_DATE AND source = 'first_party')::bigint AS views_site,
                (SELECT COALESCE(SUM(views), 0) FROM article_view_day WHERE day = CURRENT_DATE AND source = 'google_analytics')::bigint AS views_analytics,
                (SELECT COUNT(*) FROM counted_visitor)::bigint AS readers
            "#,
        )
        .get_result::<SummaryQuery>(&mut connection)
        .await
        .map_err(AppError::database)?;
        let hours = diesel::sql_query(
            r#"
            SELECT date_trunc('hour', seen_at) AS at,
                   COUNT(*)::bigint AS opens,
                   COUNT(DISTINCT visitor_id)::bigint AS readers
            FROM counted_event
            WHERE seen_at >= NOW() - INTERVAL '24 hours'
            GROUP BY 1
            ORDER BY 1
            "#,
        )
        .load::<TimedQuery>(&mut connection)
        .await
        .map_err(AppError::database)?;
        let days = diesel::sql_query(
            r#"
            SELECT (seen_at AT TIME ZONE 'UTC')::date AS day,
                   COUNT(*)::bigint AS opens,
                   COUNT(DISTINCT visitor_id)::bigint AS readers
            FROM counted_event
            WHERE seen_at >= NOW() - INTERVAL '14 days'
            GROUP BY 1
            ORDER BY 1
            "#,
        )
        .load::<DayQuery>(&mut connection)
        .await
        .map_err(AppError::database)?;
        let pages = diesel::sql_query(
            r#"
            SELECT COALESCE(NULLIF(title, ''), path) AS label,
                   path,
                   COUNT(*)::bigint AS opens,
                   COUNT(DISTINCT visitor_id)::bigint AS readers
            FROM counted_event
            WHERE seen_at >= date_trunc('day', NOW())
            GROUP BY 1, 2
            ORDER BY opens DESC, readers DESC
            LIMIT 8
            "#,
        )
        .load::<PageQuery>(&mut connection)
        .await
        .map_err(AppError::database)?;
        let articles = diesel::sql_query(
            r#"
            SELECT
                a.id,
                a.slug::text AS slug,
                COALESCE(a.published_title, a.draft_title, '') AS title,
                COALESCE(SUM(v.views), 0)::bigint AS views,
                COALESCE(SUM(v.views) FILTER (WHERE v.day = CURRENT_DATE), 0)::bigint AS views_today,
                COALESCE(SUM(v.views) FILTER (WHERE v.source = 'first_party'), 0)::bigint AS first_party,
                COALESCE(SUM(v.views) FILTER (WHERE v.source = 'google_analytics'), 0)::bigint AS google_analytics
            FROM article a
            LEFT JOIN article_view_day v ON v.article_id = a.id
            GROUP BY a.id
            ORDER BY views_today DESC, views DESC
            LIMIT 8
            "#,
        )
        .load::<ArticleRankQuery>(&mut connection)
        .await
        .map_err(AppError::database)?;
        let places = diesel::sql_query(
            r#"
            SELECT place,
                   MAX(latitude) AS latitude,
                   MAX(longitude) AS longitude,
                   COUNT(*)::bigint AS opens,
                   COUNT(DISTINCT visitor_id)::bigint AS readers,
                   BOOL_OR(seen_at > NOW() - INTERVAL '15 minutes') AS live
            FROM counted_event
            WHERE place IS NOT NULL AND latitude IS NOT NULL AND longitude IS NOT NULL
              AND seen_at >= NOW() - INTERVAL '14 days'
            GROUP BY place
            ORDER BY opens DESC
            LIMIT 8
            "#,
        )
        .load::<PlaceRankQuery>(&mut connection)
        .await
        .map_err(AppError::database)?;
        let sources = named_counts(
            &mut connection,
            r#"
            SELECT COALESCE(NULLIF(referrer, ''), 'Direct') AS name,
                   COUNT(*)::bigint AS opens
            FROM counted_event
            WHERE seen_at >= date_trunc('day', NOW())
            GROUP BY 1
            ORDER BY opens DESC
            LIMIT 6
            "#,
        )
        .await?;
        let screens = named_counts(
            &mut connection,
            r#"
            SELECT COALESCE(NULLIF(screen, ''), 'Unknown') AS name,
                   COUNT(*)::bigint AS opens
            FROM counted_event
            WHERE seen_at >= date_trunc('day', NOW())
            GROUP BY 1
            ORDER BY opens DESC
            LIMIT 6
            "#,
        )
        .await?;
        let activity = diesel::sql_query(
            r#"
            SELECT seen_at, path, latitude, longitude, place, title,
                   (seen_at > NOW() - INTERVAL '15 minutes') AS live
            FROM counted_event
            ORDER BY seen_at DESC
            LIMIT 12
            "#,
        )
        .load::<ActivityQuery>(&mut connection)
        .await
        .map_err(AppError::database)?;
        Ok(BoardData {
            summary: BoardSummary {
                active: summary.active,
                opens_today: summary.opens_today,
                opens_yesterday: summary.opens_yesterday,
                readers_today: summary.readers_today,
                readers_yesterday: summary.readers_yesterday,
                new_today: summary.new_today,
                new_yesterday: summary.new_yesterday,
                returning_today: summary.returning_today,
                views_today: summary.views_today,
                views_yesterday: summary.views_yesterday,
                views_site: summary.views_site,
                views_analytics: summary.views_analytics,
                readers: summary.readers,
            },
            hours: hours
                .into_iter()
                .map(|row| TimedCount {
                    at: row.at,
                    opens: row.opens,
                    readers: row.readers,
                })
                .collect(),
            days: days
                .into_iter()
                .map(|row| DayCount {
                    day: row.day,
                    opens: row.opens,
                    readers: row.readers,
                })
                .collect(),
            pages: pages
                .into_iter()
                .map(|row| PageRank {
                    label: row.label,
                    path: row.path,
                    opens: row.opens,
                    readers: row.readers,
                })
                .collect(),
            articles: articles
                .into_iter()
                .map(|row| ArticleRank {
                    id: row.id,
                    slug: row.slug,
                    title: row.title,
                    views: row.views,
                    views_today: row.views_today,
                    first_party: row.first_party,
                    google_analytics: row.google_analytics,
                })
                .collect(),
            places: places
                .into_iter()
                .map(|row| PlaceRank {
                    place: row.place,
                    latitude: row.latitude,
                    longitude: row.longitude,
                    opens: row.opens,
                    readers: row.readers,
                    live: row.live,
                })
                .collect(),
            sources,
            screens,
            activity: activity
                .into_iter()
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
        })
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
                (SELECT COUNT(*)::bigint FROM counted_visitor) AS visitors,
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

    pub async fn list_visitors(
        &self,
        order_by: &'static str,
        limit: i64,
        offset: i64,
        on: Option<NaiveDate>,
        query: Option<&str>,
    ) -> Result<(Vec<VisitorSummaryRow>, i64), AppError> {
        let mut connection = self.connection().await?;
        let pattern = query.map(like_contains);
        // counted_visitor is a view, so grouping by v.id does not make the other
        // visitor columns functionally dependent. Aggregate the events first.
        let total_sql = format!(
            "SELECT COUNT(*)::bigint AS total FROM counted_visitor v WHERE {VISITOR_LIST_FILTER}"
        );
        let total = diesel::sql_query(total_sql)
            .bind::<Nullable<Date>, _>(on)
            .bind::<Nullable<Text>, _>(pattern.clone())
            .get_result::<TotalCount>(&mut connection)
            .await
            .map_err(AppError::database)?
            .total;
        let sql = format!(
            r#"
            SELECT
                v.id,
                v.first_seen,
                v.last_seen,
                v.last_path,
                v.latitude,
                v.longitude,
                v.place,
                COALESCE(agg.visits, 0)::bigint AS visits,
                COALESCE(agg.days, 0)::bigint AS days
            FROM counted_visitor v
            LEFT JOIN (
                SELECT
                    visitor_id,
                    COUNT(id)::bigint AS visits,
                    COUNT(DISTINCT (seen_at AT TIME ZONE 'UTC')::date)::bigint AS days
                FROM counted_event
                GROUP BY visitor_id
            ) agg ON agg.visitor_id = v.id
            WHERE {VISITOR_LIST_FILTER}
            ORDER BY {order_by}
            LIMIT $3 OFFSET $4
            "#
        );
        let visitors = diesel::sql_query(sql)
            .bind::<Nullable<Date>, _>(on)
            .bind::<Nullable<Text>, _>(pattern)
            .bind::<BigInt, _>(limit)
            .bind::<BigInt, _>(offset)
            .load::<VisitorSummaryQuery>(&mut connection)
            .await
            .map_err(AppError::database)?;
        Ok((
            visitors.into_iter().map(VisitorSummaryRow::from).collect(),
            total,
        ))
    }

    pub async fn visitor(&self, id: Uuid) -> Result<VisitorSummaryRow, AppError> {
        let mut connection = self.connection().await?;
        let row = diesel::sql_query(
            r#"
            SELECT
                v.id,
                v.first_seen,
                v.last_seen,
                v.last_path,
                v.latitude,
                v.longitude,
                v.place,
                COUNT(e.id)::bigint AS visits,
                COUNT(DISTINCT (e.seen_at AT TIME ZONE 'UTC')::date)::bigint AS days
            FROM visitor v
            LEFT JOIN reader_event e ON e.visitor_id = v.id
            WHERE v.id = $1
            GROUP BY v.id
            "#,
        )
        .bind::<SqlUuid, _>(id)
        .get_result::<VisitorSummaryQuery>(&mut connection)
        .await
        .map_err(|error| match error {
            diesel::result::Error::NotFound => AppError::NotFound,
            other => AppError::database(other),
        })?;
        Ok(VisitorSummaryRow::from(row))
    }

    pub async fn visitor_events(&self, id: Uuid) -> Result<Vec<VisitorEventRow>, AppError> {
        let mut connection = self.connection().await?;
        let rows = diesel::sql_query(
            r#"
            SELECT
                e.id,
                e.seen_at,
                e.path,
                e.latitude,
                e.longitude,
                e.place,
                e.title,
                e.referrer,
                e.screen,
                article.id AS article_id,
                article.slug AS article_slug
            FROM reader_event e
            LEFT JOIN LATERAL (
                SELECT trim(both '/' from split_part(split_part(e.path, '?', 1), '#', 1)) AS trimmed
            ) cleaned ON true
            LEFT JOIN LATERAL (
                SELECT
                    split_part(cleaned.trimmed, '/', 1) AS head,
                    split_part(cleaned.trimmed, '/', 2) AS key,
                    split_part(cleaned.trimmed, '/', 3) AS tail
            ) path_key ON true
            LEFT JOIN LATERAL (
                SELECT a.id, a.slug::text AS slug
                FROM article a
                WHERE path_key.head = 'blog'
                  AND path_key.tail = ''
                  AND path_key.key <> ''
                  AND path_key.key <> 'new'
                  AND (a.slug = path_key.key OR a.id::text = path_key.key)
                LIMIT 1
            ) article ON true
            WHERE e.visitor_id = $1
            ORDER BY e.seen_at DESC
            LIMIT 200
            "#,
        )
        .bind::<SqlUuid, _>(id)
        .load::<VisitorEventQuery>(&mut connection)
        .await
        .map_err(AppError::database)?;
        Ok(rows.into_iter().map(VisitorEventRow::from).collect())
    }
}

#[derive(QueryableByName)]
struct SummaryQuery {
    #[diesel(sql_type = BigInt)]
    active: i64,
    #[diesel(sql_type = BigInt)]
    opens_today: i64,
    #[diesel(sql_type = BigInt)]
    opens_yesterday: i64,
    #[diesel(sql_type = BigInt)]
    readers_today: i64,
    #[diesel(sql_type = BigInt)]
    readers_yesterday: i64,
    #[diesel(sql_type = BigInt)]
    new_today: i64,
    #[diesel(sql_type = BigInt)]
    new_yesterday: i64,
    #[diesel(sql_type = BigInt)]
    returning_today: i64,
    #[diesel(sql_type = BigInt)]
    views_today: i64,
    #[diesel(sql_type = BigInt)]
    views_yesterday: i64,
    #[diesel(sql_type = BigInt)]
    views_site: i64,
    #[diesel(sql_type = BigInt)]
    views_analytics: i64,
    #[diesel(sql_type = BigInt)]
    readers: i64,
}

#[derive(QueryableByName)]
struct TimedQuery {
    #[diesel(sql_type = Timestamptz)]
    at: chrono::DateTime<chrono::Utc>,
    #[diesel(sql_type = BigInt)]
    opens: i64,
    #[diesel(sql_type = BigInt)]
    readers: i64,
}

#[derive(QueryableByName)]
struct DayQuery {
    #[diesel(sql_type = Date)]
    day: NaiveDate,
    #[diesel(sql_type = BigInt)]
    opens: i64,
    #[diesel(sql_type = BigInt)]
    readers: i64,
}

#[derive(QueryableByName)]
struct PageQuery {
    #[diesel(sql_type = Text)]
    label: String,
    #[diesel(sql_type = Text)]
    path: String,
    #[diesel(sql_type = BigInt)]
    opens: i64,
    #[diesel(sql_type = BigInt)]
    readers: i64,
}

#[derive(QueryableByName)]
struct ArticleRankQuery {
    #[diesel(sql_type = SqlUuid)]
    id: Uuid,
    #[diesel(sql_type = Text)]
    slug: String,
    #[diesel(sql_type = Text)]
    title: String,
    #[diesel(sql_type = BigInt)]
    views: i64,
    #[diesel(sql_type = BigInt)]
    views_today: i64,
    #[diesel(sql_type = BigInt)]
    first_party: i64,
    #[diesel(sql_type = BigInt)]
    google_analytics: i64,
}

#[derive(QueryableByName)]
struct PlaceRankQuery {
    #[diesel(sql_type = Text)]
    place: String,
    #[diesel(sql_type = Double)]
    latitude: f64,
    #[diesel(sql_type = Double)]
    longitude: f64,
    #[diesel(sql_type = BigInt)]
    opens: i64,
    #[diesel(sql_type = BigInt)]
    readers: i64,
    #[diesel(sql_type = Bool)]
    live: bool,
}

#[derive(QueryableByName)]
struct NamedQuery {
    #[diesel(sql_type = Text)]
    name: String,
    #[diesel(sql_type = BigInt)]
    opens: i64,
}

async fn named_counts(
    connection: &mut diesel_async::AsyncPgConnection,
    sql: &str,
) -> Result<Vec<NamedCount>, AppError> {
    let rows = diesel::sql_query(sql)
        .load::<NamedQuery>(connection)
        .await
        .map_err(AppError::database)?;
    Ok(rows
        .into_iter()
        .map(|row| NamedCount {
            name: row.name,
            opens: row.opens,
        })
        .collect())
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

#[derive(Debug, Clone, PartialEq)]
pub struct VisitorSummaryRow {
    pub id: Uuid,
    pub first_seen: chrono::DateTime<chrono::Utc>,
    pub last_seen: chrono::DateTime<chrono::Utc>,
    pub last_path: Option<String>,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    pub place: Option<String>,
    pub visits: i64,
    pub days: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct VisitorEventRow {
    pub id: i64,
    pub seen_at: chrono::DateTime<chrono::Utc>,
    pub path: String,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    pub place: Option<String>,
    pub title: Option<String>,
    pub referrer: Option<String>,
    pub screen: Option<String>,
    pub article_id: Option<Uuid>,
    pub article_slug: Option<String>,
}

#[derive(QueryableByName)]
struct TotalCount {
    #[diesel(sql_type = BigInt)]
    total: i64,
}

#[derive(QueryableByName)]
struct VisitorSummaryQuery {
    #[diesel(sql_type = SqlUuid)]
    id: Uuid,
    #[diesel(sql_type = Timestamptz)]
    first_seen: chrono::DateTime<chrono::Utc>,
    #[diesel(sql_type = Timestamptz)]
    last_seen: chrono::DateTime<chrono::Utc>,
    #[diesel(sql_type = Nullable<Text>)]
    last_path: Option<String>,
    #[diesel(sql_type = Nullable<Double>)]
    latitude: Option<f64>,
    #[diesel(sql_type = Nullable<Double>)]
    longitude: Option<f64>,
    #[diesel(sql_type = Nullable<Text>)]
    place: Option<String>,
    #[diesel(sql_type = BigInt)]
    visits: i64,
    #[diesel(sql_type = BigInt)]
    days: i64,
}

impl From<VisitorSummaryQuery> for VisitorSummaryRow {
    fn from(row: VisitorSummaryQuery) -> Self {
        Self {
            id: row.id,
            first_seen: row.first_seen,
            last_seen: row.last_seen,
            last_path: row.last_path,
            latitude: row.latitude,
            longitude: row.longitude,
            place: row.place,
            visits: row.visits,
            days: row.days,
        }
    }
}

#[derive(QueryableByName)]
struct VisitorEventQuery {
    #[diesel(sql_type = BigInt)]
    id: i64,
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
    #[diesel(sql_type = Nullable<Text>)]
    referrer: Option<String>,
    #[diesel(sql_type = Nullable<Text>)]
    screen: Option<String>,
    #[diesel(sql_type = Nullable<SqlUuid>)]
    article_id: Option<Uuid>,
    #[diesel(sql_type = Nullable<Text>)]
    article_slug: Option<String>,
}

impl From<VisitorEventQuery> for VisitorEventRow {
    fn from(row: VisitorEventQuery) -> Self {
        Self {
            id: row.id,
            seen_at: row.seen_at,
            path: row.path,
            latitude: row.latitude,
            longitude: row.longitude,
            place: row.place,
            title: row.title,
            referrer: row.referrer,
            screen: row.screen,
            article_id: row.article_id,
            article_slug: row.article_slug,
        }
    }
}

#[derive(QueryableByName)]
struct StaffRow {
    #[diesel(sql_type = Bool)]
    staff: bool,
}

#[cfg(test)]
mod visitor_list_pattern_tests {
    use super::like_contains;

    #[test]
    fn escapes_like_metacharacters() {
        assert_eq!(like_contains(r"100%_a\b"), r"%100\%\_a\\b%");
    }
}
