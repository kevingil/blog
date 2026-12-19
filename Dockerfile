# syntax=docker/dockerfile:1

FROM rust:1.92.0-bookworm@sha256:e90e846de4124376164ddfbaab4b0774c7bdeef5e738866295e5a90a34a307a2 AS builder

RUN apt-get update \
    && apt-get install -y --no-install-recommends libpq-dev pkg-config \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/backend
COPY backend/Cargo.toml backend/Cargo.lock backend/rust-toolchain.toml backend/diesel.toml ./

# Pre-compile all crate dependencies in a dedicated Docker layer so changes to
# `backend/src/` or `backend/migrations/` reuse compiled deps instead of
# rebuilding aws-sdk-s3, aws-lc-sys, rquickjs, diesel, and utoipa from scratch.
RUN mkdir -p src/bin \
    && printf 'pub fn _docker_cache_stub() {}\n' > src/lib.rs \
    && printf 'fn main() {}\n' > src/main.rs \
    && for bin in backfill_media export_openapi external_fixtures migrate schema_fingerprint seed stamp_diesel_migrations; do \
        printf 'fn main() {}\n' > "src/bin/${bin}.rs"; \
    done
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/usr/local/cargo/git \
    cargo build --locked --release \
        --bin blog-backend \
        --bin migrate \
        --bin seed \
        --bin stamp-diesel-migrations \
        --bin schema-fingerprint \
        --bin external-fixtures \
        --bin backfill-media

RUN rm -rf src \
        target/release/.fingerprint/blog-backend-* \
        target/release/deps/libblog_backend* \
        target/release/deps/blog_backend* \
        target/release/blog-backend \
        target/release/migrate \
        target/release/seed \
        target/release/stamp-diesel-migrations \
        target/release/schema-fingerprint \
        target/release/external-fixtures \
        target/release/backfill-media
COPY backend/migrations ./migrations
COPY backend/src ./src
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/usr/local/cargo/git \
    cargo build --locked --release \
        --bin blog-backend \
        --bin migrate \
        --bin seed \
        --bin stamp-diesel-migrations \
        --bin schema-fingerprint \
        --bin external-fixtures \
        --bin backfill-media

FROM debian:bookworm-slim@sha256:7b140f374b289a7c2befc338f42ebe6441b7ea838a042bbd5acbfca6ec875818

# libheif >= 1.18 reads iPhone HEIC from iOS 18. Bookworm's default is 1.15.1.
COPY scripts/install-heif.sh /tmp/install-heif.sh
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl libpq5 \
    && bash /tmp/install-heif.sh \
    && useradd --system --uid 10001 --create-home blog \
    && rm -rf /var/lib/apt/lists/* /tmp/install-heif.sh

COPY --from=builder /app/backend/target/release/blog-backend /usr/local/bin/blog-backend
COPY --from=builder /app/backend/target/release/migrate /usr/local/bin/migrate
COPY --from=builder /app/backend/target/release/seed /usr/local/bin/seed
COPY --from=builder /app/backend/target/release/stamp-diesel-migrations /usr/local/bin/stamp-diesel-migrations
COPY --from=builder /app/backend/target/release/schema-fingerprint /usr/local/bin/schema-fingerprint
COPY --from=builder /app/backend/target/release/external-fixtures /usr/local/bin/external-fixtures
COPY --from=builder /app/backend/target/release/backfill-media /usr/local/bin/backfill-media

COPY --chmod=755 scripts/pre-deploy.sh /usr/local/bin/pre-deploy
COPY --chmod=755 scripts/fly-entrypoint.sh /usr/local/bin/fly-entrypoint

USER 10001
ENV PORT=8080
EXPOSE 8080
# Release commands and the server both pass through this so the Supabase CA
# exists before either process starts.
ENTRYPOINT ["/usr/local/bin/fly-entrypoint"]
CMD ["/usr/local/bin/blog-backend"]
