use std::sync::Arc;

use crate::core::stats::StatsService;

#[derive(Clone)]
pub struct StatsState {
    service: Arc<StatsService>,
}

impl StatsState {
    pub const fn new(service: Arc<StatsService>) -> Self {
        Self { service }
    }

    pub fn service(&self) -> &StatsService {
        &self.service
    }
}
