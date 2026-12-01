mod ports;
mod service;
mod types;
mod url;

pub use ports::{ArticleLookupPort, EmbeddingPort, FetchExtractPort, SourceRepository};
pub use service::SourceService;
pub use url::source_url_key;
pub use types::{
    AgentResourceSelection, CreateSourceRequest, MetaData, ScrapedContent, Source, SourceByUrl,
    SourceListOptions, SourceListResponse, SourceWithArticle, UpdateSourceRequest,
};
