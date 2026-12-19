mod ai_search;
mod blurhash;
mod enrichment;
mod heif;
mod image_match;
mod remote;
mod repository;
mod service;
mod types;
mod upload_link;
mod variants;

pub use ai_search::{
    AgentFilterInput, AgentSearchStep, AgenticSearchOutput, AgenticSearchPlanner,
    AgenticSearchSelection, ArchiveResult, BatchDeleteFailure, BatchDeleteResult, DateRangeFilter,
    FileDetailResult, FileSearchHit, FileSearchQuery, FileSearchResult, FileUsageRef,
    ImageAnalysis, ImageEmbeddingProvider, ImageVisionAnalyzer, IndexBatchResult, MediaTypeFilter,
    OrientationFilter, ParsedQueryFilters, ParsedSearchQuery, QueryParser, SearchMode, SearchSort,
    StorageAgentToolbox, StorageStats, TagCount, embedding_document, normalize_tags,
};
pub use blurhash::{blurhash_from_bytes, blurhash_from_image};
pub use enrichment::{EnrichmentJob, EnrichmentQueue, EnrichmentWorker};
pub use image_match::{
    candidate_object_keys, header_upload, unlinked_image_like_patterns, urls_match_upload,
};
pub use remote::{RemoteImage, RemoteImageSource};
pub use repository::{
    AiMetadataUpdate, ResolvedImage, SemanticCandidate, UploadRepository, resolve_image,
};
pub use service::{ListResult, ObjectStore, RecordedUpload, StorageService, public_url};
pub use types::{
    FileData, FileIndex, FolderData, ImageAsset, ObjectEntry, ObjectListing, StoredVariant,
    UploadFile, UploadListing, UploadMetadataInput, VARIANTS_PREFIX, VariantKind,
    in_directory_tree, is_rendition_key, object_filename, parent_directory,
};
pub use upload_link::{UPLOAD_LINK_TTL_MINUTES, UploadGrant, UploadLinkSigner};
pub use variants::{EncodedVariant, ProcessedImage, process_image, wants_variants};
