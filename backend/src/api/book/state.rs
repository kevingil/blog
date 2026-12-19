use std::sync::Arc;

use crate::core::book::BookService;

#[derive(Clone)]
pub struct BookState {
    service: Arc<BookService>,
}

impl BookState {
    pub const fn new(service: Arc<BookService>) -> Self {
        Self { service }
    }

    pub fn service(&self) -> &BookService {
        &self.service
    }
}
