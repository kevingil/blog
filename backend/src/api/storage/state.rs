use std::sync::Arc;

use crate::{
    core::storage::{RemoteImageSource, StorageService, UploadLinkSigner},
    error::AppError,
};

#[derive(Clone)]
pub struct StorageState {
    service: Arc<StorageService>,
    remote_images: Option<Arc<dyn RemoteImageSource>>,
    upload_links: Option<UploadLinks>,
}

/// Signs upload links and knows the public API origin to put in front of them.
#[derive(Clone)]
pub struct UploadLinks {
    pub signer: UploadLinkSigner,
    pub public_api_url: String,
}

impl StorageState {
    pub fn new(service: Arc<StorageService>) -> Self {
        Self {
            service,
            remote_images: None,
            upload_links: None,
        }
    }

    #[must_use]
    pub fn with_remote_images(mut self, source: Arc<dyn RemoteImageSource>) -> Self {
        self.remote_images = Some(source);
        self
    }

    #[must_use]
    pub fn with_upload_links(mut self, signer: UploadLinkSigner, public_api_url: String) -> Self {
        self.upload_links = Some(UploadLinks {
            signer,
            public_api_url: public_api_url.trim_end_matches('/').to_owned(),
        });
        self
    }

    pub fn service(&self) -> Result<&StorageService, AppError> {
        Ok(&self.service)
    }

    pub fn remote_images(&self) -> Result<&dyn RemoteImageSource, AppError> {
        self.remote_images
            .as_deref()
            .ok_or_else(|| AppError::external("image import is not configured"))
    }

    pub fn upload_links(&self) -> Result<&UploadLinks, AppError> {
        self.upload_links
            .as_ref()
            .ok_or_else(|| AppError::external("upload links are not configured"))
    }
}
