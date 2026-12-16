use async_trait::async_trait;

use crate::error::AppError;

/// An image downloaded from a public URL, with its type sniffed from the bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteImage {
    pub bytes: Vec<u8>,
    pub content_type: String,
    pub extension: String,
}

/// Downloads an image from a public http(s) URL, refusing private network
/// targets, oversized bodies, and anything that is not an image.
#[async_trait]
pub trait RemoteImageSource: Send + Sync {
    async fn fetch_image(&self, url: &str) -> Result<RemoteImage, AppError>;
}
