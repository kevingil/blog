use std::sync::Arc;

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use crate::error::AppError;

use super::FileData;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImageAnalysis {
    pub caption: String,
    pub description: String,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SearchMode {
    #[default]
    Hybrid,
    Semantic,
    Keyword,
    Agentic,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SearchSort {
    #[default]
    Relevance,
    Newest,
    Oldest,
    Largest,
    Smallest,
    Name,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OrientationFilter {
    Landscape,
    Portrait,
    Square,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MediaTypeFilter {
    #[default]
    All,
    Images,
    Documents,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DateRangeFilter {
    Today,
    #[serde(rename = "7d")]
    Last7Days,
    #[serde(rename = "30d")]
    Last30Days,
    #[serde(rename = "year")]
    LastYear,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ParsedQueryFilters {
    pub used: Option<bool>,
    pub orientation: Option<OrientationFilter>,
    pub folder: Option<String>,
    pub media_type: Option<MediaTypeFilter>,
    pub date_range: Option<DateRangeFilter>,
    pub min_size: Option<i64>,
    pub max_size: Option<i64>,
    pub archived: Option<bool>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ParsedSearchQuery {
    pub filters: ParsedQueryFilters,
    pub free_text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileUsageRef {
    pub kind: String,
    pub id: Uuid,
    pub title: String,
    pub path: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileDetailResult {
    pub file: FileData,
    pub used_in: Vec<FileUsageRef>,
    pub similar: Vec<FileData>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ArchiveResult {
    pub updated: Vec<String>,
    pub archived: bool,
}

#[derive(Debug, Clone, Default)]
pub struct FileSearchQuery {
    pub query: String,
    pub mode: SearchMode,
    pub prefix: Option<String>,
    pub only_images: bool,
    pub media_type: MediaTypeFilter,
    pub used: Option<bool>,
    pub unused_only: bool,
    pub indexed_only: bool,
    pub archived: Option<bool>,
    pub date_range: Option<DateRangeFilter>,
    pub tags: Vec<String>,
    pub orientation: Option<OrientationFilter>,
    pub min_size: Option<i64>,
    pub max_size: Option<i64>,
    pub sort: SearchSort,
    pub limit: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub struct FileSearchHit {
    pub file: FileData,
    pub score: f32,
    pub match_reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgentSearchStep {
    pub tool: String,
    pub summary: String,
    pub result_count: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub struct FileSearchResult {
    pub mode_used: SearchMode,
    pub fallback_used: bool,
    pub answer: Option<String>,
    pub steps: Vec<AgentSearchStep>,
    pub hits: Vec<FileSearchHit>,
    pub total: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TagCount {
    pub tag: String,
    pub count: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct StorageStats {
    pub total_files: i64,
    pub total_images: i64,
    pub total_bytes: i64,
    pub indexed_images: i64,
    pub unindexed_images: i64,
    pub unused_files: i64,
    pub archived_files: i64,
    pub top_tags: Vec<TagCount>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BatchDeleteFailure {
    pub key: String,
    pub reason: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct BatchDeleteResult {
    pub deleted: Vec<String>,
    pub failed: Vec<BatchDeleteFailure>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct IndexBatchResult {
    pub indexed: usize,
    pub skipped: usize,
    pub failed: usize,
    pub files: Vec<FileData>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct AgentFilterInput {
    pub prefix: Option<String>,
    pub tags: Vec<String>,
    pub orientation: Option<OrientationFilter>,
    pub only_images: bool,
    pub unused_only: bool,
    pub min_width: Option<i32>,
    pub min_size: Option<i64>,
    pub max_size: Option<i64>,
    pub limit: Option<usize>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgenticSearchSelection {
    pub key: String,
    pub reason: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AgenticSearchOutput {
    pub answer: String,
    pub selections: Vec<AgenticSearchSelection>,
    pub steps: Vec<AgentSearchStep>,
}

#[async_trait]
pub trait ImageVisionAnalyzer: Send + Sync {
    async fn analyze_image(
        &self,
        bytes: &[u8],
        content_type: &str,
        filename: &str,
        directory: &str,
    ) -> Result<ImageAnalysis, AppError>;
}

#[async_trait]
pub trait ImageEmbeddingProvider: Send + Sync {
    async fn generate_embedding(&self, text: &str) -> Result<Vec<f32>, AppError>;
}

#[async_trait]
pub trait StorageAgentToolbox: Send + Sync {
    async fn library_overview(&self, prefix: Option<&str>) -> Result<serde_json::Value, AppError>;
    async fn semantic_search(
        &self,
        query: &str,
        prefix: Option<&str>,
        limit: usize,
    ) -> Result<Vec<FileSearchHit>, AppError>;
    async fn filter_files(&self, filter: AgentFilterInput) -> Result<Vec<FileSearchHit>, AppError>;
}

#[async_trait]
pub trait AgenticSearchPlanner: Send + Sync {
    async fn search(
        &self,
        query: &str,
        prefix: Option<&str>,
        toolbox: Arc<dyn StorageAgentToolbox>,
        cancellation: CancellationToken,
    ) -> Result<AgenticSearchOutput, AppError>;
}

#[async_trait]
pub trait QueryParser: Send + Sync {
    async fn parse_query(
        &self,
        query: &str,
        available_folders: &[String],
        cancellation: CancellationToken,
    ) -> Result<ParsedSearchQuery, AppError>;
}

pub fn normalize_tags(tags: Vec<String>) -> Vec<String> {
    let mut out = Vec::new();
    for raw in tags {
        let cleaned = raw
            .trim()
            .trim_start_matches('#')
            .to_ascii_lowercase()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join("-");
        if cleaned.is_empty() || cleaned.len() > 48 {
            continue;
        }
        if !out.iter().any(|existing| existing == &cleaned) {
            out.push(cleaned);
        }
        if out.len() >= 16 {
            break;
        }
    }
    out
}

pub fn embedding_document(
    filename: &str,
    directory: &str,
    caption: Option<&str>,
    description: Option<&str>,
    tags: &[String],
) -> String {
    let mut parts = Vec::new();
    if !filename.trim().is_empty() {
        parts.push(format!("file: {}", filename.trim()));
    }
    if !directory.trim().is_empty() {
        parts.push(format!("folder: {}", directory.trim()));
    }
    if let Some(caption) = caption.map(str::trim).filter(|value| !value.is_empty()) {
        parts.push(format!("caption: {caption}"));
    }
    if let Some(description) = description.map(str::trim).filter(|value| !value.is_empty()) {
        parts.push(format!("description: {description}"));
    }
    if !tags.is_empty() {
        parts.push(format!("tags: {}", tags.join(", ")));
    }
    parts.join(" | ")
}

#[cfg(test)]
mod tests {
    use super::{embedding_document, normalize_tags};

    #[test]
    fn normalizes_and_deduplicates_tags() {
        let tags = normalize_tags(vec![
            " #Sunset ".to_owned(),
            "golden hour".to_owned(),
            "sunset".to_owned(),
            "".to_owned(),
        ]);
        assert_eq!(tags, vec!["sunset", "golden-hour"]);
    }

    #[test]
    fn builds_canonical_embedding_document() {
        let doc = embedding_document(
            "coast-sunset.jpg",
            "travel/california",
            Some("Golden sunset over coastal cliffs"),
            Some("Warm amber sunlight reflecting on calm Pacific waves."),
            &["sunset".to_owned(), "ocean".to_owned()],
        );
        assert!(doc.contains("file: coast-sunset.jpg"));
        assert!(doc.contains("folder: travel/california"));
        assert!(doc.contains("caption: Golden sunset over coastal cliffs"));
        assert!(doc.contains("tags: sunset, ocean"));
    }
}
