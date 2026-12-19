use chrono::{NaiveDate, Utc};
use uuid::Uuid;

use crate::{
    database::repository::stats::{
        ActivityRow, ArticleRank, ArticleViewTotal, BoardSummary, DayCount, DieselStatsRepository,
        NamedCount, PageRank, PlaceRank, PopularArticleRow, TimedCount, VisitorEventRow,
        VisitorPlaceRow, VisitorSummaryRow,
    },
    error::AppError,
};

use super::{
    article_key_from_path,
    series::{fill_days, fill_hours, CountPoint},
    visitors::VisitorListRequest,
    zone::zone_point,
};

const MAX_SYNC_ROWS: usize = 2000;
const GOOGLE_ANALYTICS: &str = "google_analytics";

pub struct Dashboard {
    pub summary: BoardSummary,
    pub hours: Vec<CountPoint>,
    pub days: Vec<CountPoint>,
    pub pages: Vec<PageRank>,
    pub articles: Vec<ArticleRank>,
    pub places: Vec<PlaceRank>,
    pub sources: Vec<NamedCount>,
    pub screens: Vec<NamedCount>,
    pub activity: Vec<ActivityRow>,
}

pub struct VisitorList {
    pub visitors: Vec<VisitorSummaryRow>,
    pub total: i64,
    pub page: i64,
    pub limit: i64,
}

pub struct VisitorProfile {
    pub visitor: VisitorSummaryRow,
    pub events: Vec<VisitorEventRow>,
}

pub struct Visit<'a> {
    pub visitor_id: Uuid,
    pub path: &'a str,
    pub zone: Option<&'a str>,
    pub referrer: Option<&'a str>,
    pub screen: Option<&'a str>,
}

fn clean_referrer(value: Option<&str>) -> Option<String> {
    let value = value?.trim();
    if value.is_empty() || value.len() > 120 {
        return None;
    }
    if value
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | ':'))
    {
        Some(value.to_owned())
    } else {
        None
    }
}

fn clean_screen(value: Option<&str>) -> Option<&'static str> {
    match value.map(str::trim) {
        Some("small") => Some("small"),
        Some("medium") => Some("medium"),
        Some("wide") => Some("wide"),
        _ => None,
    }
}

#[derive(Clone)]
pub struct StatsService {
    repository: DieselStatsRepository,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AnalyticsRow {
    pub slug: String,
    pub day: NaiveDate,
    pub views: i32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncResult {
    pub updated: i64,
    pub missing: Vec<String>,
}

impl StatsService {
    pub fn new(repository: DieselStatsRepository) -> Self {
        Self { repository }
    }

    pub async fn record(&self, visit: Visit<'_>) -> Result<bool, AppError> {
        let path = visit.path.trim();
        if path.is_empty() || path.len() > 2048 {
            return Err(AppError::InvalidInput(
                "path is required and must be at most 2048 characters".to_owned(),
            ));
        }
        if self.repository.is_staff(visit.visitor_id).await? {
            return Ok(false);
        }
        let place = visit.zone.and_then(zone_point);
        let referrer = clean_referrer(visit.referrer);
        let screen = clean_screen(visit.screen);
        self.repository
            .touch_visitor(visit.visitor_id, path, place)
            .await?;
        let key = article_key_from_path(path);
        self.repository
            .record_event(
                visit.visitor_id,
                path,
                place,
                key,
                referrer.as_deref(),
                screen,
            )
            .await?;
        let Some(key) = key else {
            return Ok(false);
        };
        self.repository.increment_article(key).await
    }

    /// A browser that carries a signed-in session is the author's or another
    /// account holder's, so none of its visits count.
    pub async fn mark_staff(&self, visitor_id: Uuid) -> Result<(), AppError> {
        self.repository.mark_staff(visitor_id).await
    }

    pub async fn popular(
        &self,
        limit: i64,
    ) -> Result<
        (
            i64,
            i64,
            i64,
            i64,
            Vec<PopularArticleRow>,
            Vec<VisitorPlaceRow>,
            Vec<ActivityRow>,
        ),
        AppError,
    > {
        let limit = limit.clamp(1, 50);
        let (visitors, views) = self.repository.totals().await?;
        let articles = self.repository.popular(limit).await?;
        let places = self.repository.places().await?;
        let (active, opened_today, activity) = self.repository.activity().await?;
        Ok((
            visitors,
            views,
            active,
            opened_today,
            articles,
            places,
            activity,
        ))
    }

    pub async fn dashboard(&self) -> Result<Dashboard, AppError> {
        let board = self.repository.load_board().await?;
        let now = Utc::now();
        let hours = fill_hours(
            now,
            &board
                .hours
                .iter()
                .map(|row: &TimedCount| (row.at, row.opens, row.readers))
                .collect::<Vec<_>>(),
        );
        let today = now.date_naive();
        let days = fill_days(
            today,
            &board
                .days
                .iter()
                .map(|row: &DayCount| (row.day, row.opens, row.readers))
                .collect::<Vec<_>>(),
        )
        .into_iter()
        .map(|(day, opens, readers)| CountPoint {
            at: day.and_hms_opt(0, 0, 0).unwrap_or_default().and_utc(),
            opens,
            readers,
        })
        .collect();
        Ok(Dashboard {
            summary: board.summary,
            hours,
            days,
            pages: board.pages,
            articles: board.articles,
            places: board.places,
            sources: board.sources,
            screens: board.screens,
            activity: board.activity,
        })
    }

    pub async fn view_totals(&self) -> Result<Vec<ArticleViewTotal>, AppError> {
        self.repository.view_totals().await
    }

    pub async fn visitors(&self, request: VisitorListRequest) -> Result<VisitorList, AppError> {
        let (visitors, total) = self
            .repository
            .list_visitors(
                request.sort.order_by(request.direction),
                request.limit,
                request.offset,
                request.on,
                request.query.as_deref(),
            )
            .await?;
        Ok(VisitorList {
            visitors,
            total,
            page: request.page,
            limit: request.limit,
        })
    }

    pub async fn visitor(&self, id: Uuid) -> Result<VisitorProfile, AppError> {
        let visitor = self.repository.visitor(id).await?;
        let events = self.repository.visitor_events(id).await?;
        Ok(VisitorProfile { visitor, events })
    }

    pub async fn sync_google_analytics(
        &self,
        source: &str,
        rows: Vec<AnalyticsRow>,
    ) -> Result<SyncResult, AppError> {
        if source != GOOGLE_ANALYTICS {
            return Err(AppError::InvalidInput(
                "source must be google_analytics".to_owned(),
            ));
        }
        if rows.len() > MAX_SYNC_ROWS {
            return Err(AppError::InvalidInput(format!(
                "at most {MAX_SYNC_ROWS} rows can be synced at once"
            )));
        }
        let mut updated = 0;
        let mut missing = Vec::new();
        for row in rows {
            if row.views < 0 {
                return Err(AppError::InvalidInput(
                    "views must be zero or greater".to_owned(),
                ));
            }
            if self
                .repository
                .upsert_analytics(&row.slug, row.day, row.views)
                .await?
            {
                updated += 1;
            } else {
                missing.push(row.slug);
            }
        }
        Ok(SyncResult { updated, missing })
    }
}
