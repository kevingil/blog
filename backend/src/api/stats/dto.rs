use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::{
    core::stats::AnalyticsRow,
    database::repository::stats::{
        ActivityRow, ArticleViewTotal, PopularArticleRow, VisitorEventRow, VisitorPlaceRow,
        VisitorSummaryRow,
    },
};

#[derive(Debug, Deserialize, ToSchema)]
pub struct RecordVisitRequest {
    pub visitor_id: Uuid,
    pub path: String,
    #[serde(default)]
    pub zone: Option<String>,
    #[serde(default)]
    pub referrer: Option<String>,
    #[serde(default)]
    pub screen: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct RecordVisitResponse {
    pub visitor_id: Uuid,
    pub article_recorded: bool,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct PopularQuery {
    pub limit: Option<i64>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct PopularArticleResponse {
    pub id: Uuid,
    pub slug: String,
    pub title: String,
    pub views: i64,
    pub first_party: i64,
    pub google_analytics: i64,
}

impl From<PopularArticleRow> for PopularArticleResponse {
    fn from(row: PopularArticleRow) -> Self {
        Self {
            id: row.id,
            slug: row.slug,
            title: row.title,
            views: row.views,
            first_party: row.first_party,
            google_analytics: row.google_analytics,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct PopularStatsResponse {
    pub visitors: i64,
    pub views: i64,
    pub active: i64,
    pub opened_today: i64,
    pub articles: Vec<PopularArticleResponse>,
    pub places: Vec<VisitorPlaceResponse>,
    pub activity: Vec<ActivityResponse>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ActivityResponse {
    pub seen_at: DateTime<Utc>,
    pub path: String,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    pub place: Option<String>,
    pub title: Option<String>,
    pub live: bool,
}

impl From<ActivityRow> for ActivityResponse {
    fn from(row: ActivityRow) -> Self {
        Self {
            seen_at: row.seen_at,
            path: row.path,
            latitude: row.latitude,
            longitude: row.longitude,
            place: row.place,
            title: row.title,
            live: row.live,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct VisitorPlaceResponse {
    pub latitude: f64,
    pub longitude: f64,
    pub place: String,
    pub visitors: i64,
    pub last_seen: DateTime<Utc>,
    pub live: bool,
}

impl From<VisitorPlaceRow> for VisitorPlaceResponse {
    fn from(row: VisitorPlaceRow) -> Self {
        Self {
            latitude: row.latitude,
            longitude: row.longitude,
            place: row.place,
            visitors: row.visitors,
            last_seen: row.last_seen,
            live: row.live,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ArticleViewCountResponse {
    pub article_id: Uuid,
    pub views: i64,
}

impl From<ArticleViewTotal> for ArticleViewCountResponse {
    fn from(row: ArticleViewTotal) -> Self {
        Self {
            article_id: row.article_id,
            views: row.views,
        }
    }
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct SyncStatsRequest {
    pub source: String,
    pub rows: Vec<SyncStatRow>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct SyncStatRow {
    pub slug: String,
    /// Calendar day, `YYYY-MM-DD`.
    pub day: String,
    pub views: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SyncStatsResponse {
    pub updated: i64,
    pub missing: Vec<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DashboardResponse {
    pub summary: DashboardSummaryResponse,
    pub hours: Vec<CountPointResponse>,
    pub days: Vec<CountPointResponse>,
    pub pages: Vec<PageRankResponse>,
    pub articles: Vec<ArticleRankResponse>,
    pub places: Vec<PlaceRankResponse>,
    pub sources: Vec<NamedCountResponse>,
    pub screens: Vec<NamedCountResponse>,
    pub activity: Vec<ActivityResponse>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DashboardSummaryResponse {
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

#[derive(Debug, Serialize, ToSchema)]
pub struct CountPointResponse {
    pub at: DateTime<Utc>,
    pub opens: i64,
    pub readers: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct PageRankResponse {
    pub label: String,
    pub path: String,
    pub opens: i64,
    pub readers: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ArticleRankResponse {
    pub id: Uuid,
    pub slug: String,
    pub title: String,
    pub views: i64,
    pub views_today: i64,
    pub first_party: i64,
    pub google_analytics: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct PlaceRankResponse {
    pub place: String,
    pub latitude: f64,
    pub longitude: f64,
    pub opens: i64,
    pub readers: i64,
    pub live: bool,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct NamedCountResponse {
    pub name: String,
    pub opens: i64,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct VisitorListQuery {
    /// 1-based page. Defaults to 1.
    pub page: Option<i64>,
    /// Page size, from 1 to 100. Defaults to 25.
    pub limit: Option<i64>,
    /// `visits` (default), `days`, `first_seen`, or `last_seen`.
    pub sort: Option<String>,
    /// `asc` or `desc`. Defaults to `desc`.
    pub order: Option<String>,
    /// Case-insensitive match on place, path, title, or visitor id.
    pub q: Option<String>,
    /// UTC calendar day, `YYYY-MM-DD`. Only visitors with an open that day.
    pub date: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct VisitorSummaryResponse {
    pub id: Uuid,
    pub first_seen: DateTime<Utc>,
    pub last_seen: DateTime<Utc>,
    pub last_path: Option<String>,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    pub place: Option<String>,
    pub visits: i64,
    pub days: i64,
}

impl From<VisitorSummaryRow> for VisitorSummaryResponse {
    fn from(row: VisitorSummaryRow) -> Self {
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

#[derive(Debug, Serialize, ToSchema)]
pub struct VisitorListResponse {
    pub visitors: Vec<VisitorSummaryResponse>,
    pub total: i64,
    pub page: i64,
    pub limit: i64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct VisitorEventResponse {
    pub id: i64,
    pub seen_at: DateTime<Utc>,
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

impl From<VisitorEventRow> for VisitorEventResponse {
    fn from(row: VisitorEventRow) -> Self {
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

#[derive(Debug, Serialize, ToSchema)]
pub struct VisitorProfileResponse {
    pub visitor: VisitorSummaryResponse,
    pub events: Vec<VisitorEventResponse>,
}

pub fn analytics_rows(rows: Vec<SyncStatRow>) -> Result<Vec<AnalyticsRow>, String> {
    rows.into_iter()
        .map(|row| {
            let day = NaiveDate::parse_from_str(&row.day, "%Y-%m-%d")
                .map_err(|_| format!("day must be YYYY-MM-DD ({})", row.day))?;
            let views = i32::try_from(row.views).map_err(|_| "views are too large".to_owned())?;
            if row.slug.trim().is_empty() {
                return Err("slug is required".to_owned());
            }
            Ok(AnalyticsRow {
                slug: row.slug,
                day,
                views,
            })
        })
        .collect()
}
