use std::sync::Arc;
use std::time::Duration;

use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use super::StorageService;

const QUEUE_CAPACITY: usize = 256;
const MAX_ATTEMPTS: i32 = 3;
const RETRY_DELAYS_SECS: [u64; 2] = [2, 8];

/// Non-blocking handle used by `StorageService` to enqueue uploaded images for
/// asynchronous background enrichment (vision description, alt text, tags, and
/// pgvector embedding) without delaying the upload HTTP response.
#[derive(Clone)]
pub struct EnrichmentQueue {
    sender: mpsc::Sender<Uuid>,
}

impl EnrichmentQueue {
    pub fn channel() -> (Self, mpsc::Receiver<Uuid>) {
        let (sender, receiver) = mpsc::channel(QUEUE_CAPACITY);
        (Self { sender }, receiver)
    }

    pub fn enqueue(&self, upload_id: Uuid) {
        if let Err(error) = self.sender.try_send(upload_id) {
            tracing::warn!(%upload_id, %error, "background file enrichment queue full or closed");
        }
    }
}

/// Owned background worker that enriches newly uploaded files one at a time,
/// retrying quietly on transient upstream errors and shutting down cleanly on
/// cancellation.
pub struct EnrichmentWorker {
    receiver: mpsc::Receiver<Uuid>,
    storage: Arc<StorageService>,
}

impl EnrichmentWorker {
    pub fn new(receiver: mpsc::Receiver<Uuid>, storage: Arc<StorageService>) -> Self {
        Self { receiver, storage }
    }

    pub async fn run(mut self, cancellation: CancellationToken) -> anyhow::Result<()> {
        loop {
            let next_id = tokio::select! {
                biased;
                () = cancellation.cancelled() => return Ok(()),
                item = self.receiver.recv() => item,
            };
            let Some(upload_id) = next_id else {
                return Ok(());
            };
            self.process_with_retries(upload_id, &cancellation).await;
        }
    }

    async fn process_with_retries(&self, upload_id: Uuid, cancellation: &CancellationToken) {
        for attempt in 1..=MAX_ATTEMPTS {
            if cancellation.is_cancelled() {
                return;
            }
            match self.storage.enrich_upload_by_id(upload_id).await {
                Ok(_) => return,
                Err(error) => {
                    tracing::warn!(
                        %upload_id,
                        attempt,
                        max_attempts = MAX_ATTEMPTS,
                        %error,
                        "background file enrichment attempt failed"
                    );
                    if attempt < MAX_ATTEMPTS {
                        let delay_secs = RETRY_DELAYS_SECS
                            .get((attempt - 1) as usize)
                            .copied()
                            .unwrap_or(10);
                        tokio::select! {
                            biased;
                            () = cancellation.cancelled() => return,
                            () = tokio::time::sleep(Duration::from_secs(delay_secs)) => {}
                        }
                    } else if let Err(record_err) = self
                        .storage
                        .record_enrichment_failure(upload_id, attempt)
                        .await
                    {
                        tracing::warn!(%upload_id, %record_err, "failed to record enrichment failure");
                    }
                }
            }
        }
    }
}
