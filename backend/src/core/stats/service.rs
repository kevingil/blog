use chrono::NaiveDate;
use uuid::Uuid;

use crate::{
    database::repository::stats::{
        ActivityRow, ArticleViewTotal, DieselStatsRepository, PopularArticleRow, VisitorPlaceRow,
    },
    error::AppError,
};

use super::{article_key_from_path, zone::zone_point};

const MAX_SYNC_ROWS: usize = 2000;
const GOOGLE_ANALYTICS: &str = "google_analytics";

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

    pub async fn record(
        &self,
        visitor_id: Uuid,
        path: &str,
        zone: Option<&str>,
    ) -> Result<bool, AppError> {
        let path = path.trim();
        if path.is_empty() || path.len() > 2048 {
            return Err(AppError::InvalidInput(
                "path is required and must be at most 2048 characters".to_owned(),
            ));
        }
        let place = zone.and_then(zone_point);
        self.repository
            .touch_visitor(visitor_id, path, place)
            .await?;
        let key = article_key_from_path(path);
        self.repository
            .record_event(visitor_id, path, place, key)
            .await?;
        let Some(key) = key else {
            return Ok(false);
        };
        self.repository.increment_article(key).await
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

    pub async fn view_totals(&self) -> Result<Vec<ArticleViewTotal>, AppError> {
        self.repository.view_totals().await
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
