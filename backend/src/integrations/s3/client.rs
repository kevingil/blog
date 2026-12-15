use async_trait::async_trait;
use aws_config::BehaviorVersion;
use aws_sdk_s3::{
    Client,
    config::{Credentials, Region},
    primitives::ByteStream,
};
use chrono::{TimeZone, Utc};
use secrecy::{ExposeSecret, SecretString};

use crate::{
    core::storage::{ObjectEntry, ObjectListing, ObjectStore},
    error::AppError,
};

#[derive(Clone)]
pub struct S3ObjectStore {
    client: Client,
    bucket: String,
}

impl S3ObjectStore {
    pub fn new(client: Client, bucket: impl Into<String>) -> Result<Self, AppError> {
        let bucket = bucket.into();
        if bucket.trim().is_empty() {
            return Err(AppError::InvalidInput(
                "S3 bucket must not be empty".to_owned(),
            ));
        }
        Ok(Self { client, bucket })
    }

    pub async fn for_s3_compatible(
        endpoint: impl Into<String>,
        access_key_id: impl Into<String>,
        secret_access_key: impl Into<String>,
        bucket: impl Into<String>,
    ) -> Result<Self, AppError> {
        let endpoint = endpoint.into();
        let access_key_id = access_key_id.into();
        let secret_access_key = SecretString::from(secret_access_key.into());
        if endpoint.trim().is_empty()
            || access_key_id.trim().is_empty()
            || secret_access_key.expose_secret().is_empty()
        {
            return Err(AppError::InvalidInput(
                "S3 endpoint and credentials must not be empty".to_owned(),
            ));
        }
        let credentials = Credentials::new(
            access_key_id,
            secret_access_key.expose_secret(),
            None,
            None,
            "blog-backend",
        );
        let shared = aws_config::defaults(BehaviorVersion::latest())
            .region(Region::new("auto"))
            .credentials_provider(credentials)
            .endpoint_url(endpoint)
            .load()
            .await;
        let config = aws_sdk_s3::config::Builder::from(&shared)
            .force_path_style(true)
            .build();
        Self::new(Client::from_conf(config), bucket)
    }

    /// Every object key under `prefix`, following continuation tokens. The
    /// trait's `list` returns one page (up to 1000 keys); offline tools such as
    /// the media backfill need the whole bucket.
    pub async fn list_all_keys(&self, prefix: &str) -> Result<Vec<ObjectEntry>, AppError> {
        let mut entries = Vec::new();
        let mut token: Option<String> = None;
        loop {
            let mut request = self
                .client
                .list_objects_v2()
                .bucket(&self.bucket)
                .prefix(prefix);
            if let Some(token) = &token {
                request = request.continuation_token(token);
            }
            let response = request.send().await.map_err(AppError::external)?;
            for object in response.contents() {
                let Some(key) = object.key() else { continue };
                let last_modified = object
                    .last_modified()
                    .and_then(|m| Utc.timestamp_opt(m.secs(), m.subsec_nanos()).single())
                    .unwrap_or_else(Utc::now);
                entries.push(ObjectEntry {
                    key: key.to_owned(),
                    last_modified,
                    size: object.size().unwrap_or_default(),
                });
            }
            match response.next_continuation_token() {
                Some(next) if response.is_truncated().unwrap_or(false) => {
                    token = Some(next.to_owned());
                }
                _ => break,
            }
        }
        Ok(entries)
    }
}

#[async_trait]
impl ObjectStore for S3ObjectStore {
    async fn list(&self, prefix: &str, delimiter: Option<&str>) -> Result<ObjectListing, AppError> {
        let mut request = self
            .client
            .list_objects_v2()
            .bucket(&self.bucket)
            .prefix(prefix);
        if let Some(delimiter) = delimiter {
            request = request.delimiter(delimiter);
        }
        let response = request.send().await.map_err(AppError::external)?;
        let mut objects = Vec::with_capacity(response.contents().len());
        for object in response.contents() {
            let key = object
                .key()
                .ok_or(AppError::external("object listing is missing a key"))?;
            let modified = object
                .last_modified()
                .ok_or(AppError::external("object listing is missing a timestamp"))?;
            let last_modified = Utc
                .timestamp_opt(modified.secs(), modified.subsec_nanos())
                .single()
                .ok_or(AppError::external("object timestamp is invalid"))?;
            objects.push(ObjectEntry {
                key: key.to_owned(),
                last_modified,
                size: object.size().unwrap_or_default(),
            });
        }
        let common_prefixes = response
            .common_prefixes()
            .iter()
            .filter_map(|prefix| prefix.prefix().map(ToOwned::to_owned))
            .collect();
        Ok(ObjectListing {
            objects,
            common_prefixes,
        })
    }

    async fn put(&self, key: &str, data: Vec<u8>) -> Result<(), AppError> {
        self.put_with_content_type(key, data, "application/octet-stream")
            .await
    }

    async fn put_with_content_type(
        &self,
        key: &str,
        data: Vec<u8>,
        content_type: &str,
    ) -> Result<(), AppError> {
        self.client
            .put_object()
            .bucket(&self.bucket)
            .key(key)
            .content_type(content_type)
            .body(ByteStream::from(data))
            .send()
            .await
            .map(|_| ())
            .map_err(AppError::external)
    }

    async fn delete(&self, key: &str) -> Result<(), AppError> {
        self.client
            .delete_object()
            .bucket(&self.bucket)
            .key(key)
            .send()
            .await
            .map(|_| ())
            .map_err(AppError::external)
    }

    async fn get(&self, key: &str) -> Result<Vec<u8>, AppError> {
        let response = self
            .client
            .get_object()
            .bucket(&self.bucket)
            .key(key)
            .send()
            .await
            .map_err(|_| AppError::NotFound)?;
        let bytes = response.body.collect().await.map_err(AppError::external)?;
        Ok(bytes.into_bytes().to_vec())
    }

    async fn copy(&self, source_key: &str, destination_key: &str) -> Result<(), AppError> {
        self.client
            .copy_object()
            .bucket(&self.bucket)
            .copy_source(format!("{}/{source_key}", self.bucket))
            .key(destination_key)
            .send()
            .await
            .map(|_| ())
            .map_err(AppError::external)
    }
}
