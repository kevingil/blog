use std::sync::Arc;
use std::time::Duration;

use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use super::StorageService;

const QUEUE_CAPACITY: usize = 256;
const MAX_ATTEMPTS: i32 = 3;
const RETRY_DELAYS_SECS: [u64; 2] = [2, 8];

/// Unit of background indexing work for an uploaded file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EnrichmentJob {
    pub upload_id: Uuid,
    /// When `true`, run the vision classifier for any missing alt text, description,
    /// or tags before computing the embedding. When `false`, skip vision and only
    /// embed the existing/prefilled metadata.
    pub run_vision: bool,
}

/// Non-blocking handle used by `StorageService` to enqueue uploaded images for
/// asynchronous background enrichment (vision description, alt text, tags, and
/// pgvector embedding) without delaying the upload HTTP response.
#[derive(Clone)]
pub struct EnrichmentQueue {
    sender: mpsc::Sender<EnrichmentJob>,
}

impl EnrichmentQueue {
    pub fn channel() -> (Self, mpsc::Receiver<EnrichmentJob>) {
        let (sender, receiver) = mpsc::channel(QUEUE_CAPACITY);
        (Self { sender }, receiver)
    }

    pub fn enqueue(&self, upload_id: Uuid) {
        self.enqueue_job(EnrichmentJob {
            upload_id,
            run_vision: true,
        });
    }

    pub fn enqueue_embed_only(&self, upload_id: Uuid) {
        self.enqueue_job(EnrichmentJob {
            upload_id,
            run_vision: false,
        });
    }

    pub fn enqueue_job(&self, job: EnrichmentJob) {
        if let Err(error) = self.sender.try_send(job) {
            tracing::warn!(
                upload_id = %job.upload_id,
                run_vision = job.run_vision,
                %error,
                "background file enrichment queue full or closed"
            );
        }
    }
}

/// Owned background worker that enriches newly uploaded files one at a time,
/// retrying quietly on transient upstream errors and shutting down cleanly on
/// cancellation.
pub struct EnrichmentWorker {
    receiver: mpsc::Receiver<EnrichmentJob>,
    storage: Arc<StorageService>,
}

impl EnrichmentWorker {
    pub fn new(receiver: mpsc::Receiver<EnrichmentJob>, storage: Arc<StorageService>) -> Self {
        Self { receiver, storage }
    }

    pub async fn run(mut self, cancellation: CancellationToken) -> anyhow::Result<()> {
        loop {
            let next_job = tokio::select! {
                biased;
                () = cancellation.cancelled() => return Ok(()),
                item = self.receiver.recv() => item,
            };
            let Some(job) = next_job else {
                return Ok(());
            };
            self.process_with_retries(job, &cancellation).await;
        }
    }

    async fn process_with_retries(&self, job: EnrichmentJob, cancellation: &CancellationToken) {
        for attempt in 1..=MAX_ATTEMPTS {
            if cancellation.is_cancelled() {
                return;
            }
            match self
                .storage
                .enrich_upload_by_id_with_mode(job.upload_id, job.run_vision)
                .await
            {
                Ok(_) => return,
                Err(error) => {
                    tracing::warn!(
                        upload_id = %job.upload_id,
                        run_vision = job.run_vision,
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
                        .record_enrichment_failure(job.upload_id, attempt)
                        .await
                    {
                        tracing::warn!(upload_id = %job.upload_id, %record_err, "failed to record enrichment failure");
                    }
                }
            }
        }
    }
}
