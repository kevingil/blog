//! Short-lived upload links.
//!
//! An MCP client can only send JSON, so it cannot post a file to
//! `/storage/upload`. It asks for a link instead, and a shell on the same
//! machine (`curl -F file=@photo.jpg <link>`) sends the bytes. The link is
//! stateless: it carries the storage key, the account that asked for it, and an
//! expiry, signed with HMAC-SHA256 under a key derived from the server secret.

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::error::AppError;

use super::UploadMetadataInput;

/// How long a link stays usable.
pub const UPLOAD_LINK_TTL_MINUTES: i64 = 15;
const BLOCK: usize = 64;
const MAX_ALT_TEXT_CHARS: usize = 300;
const MAX_DESCRIPTION_CHARS: usize = 1000;

#[derive(Clone)]
pub struct UploadLinkSigner {
    key: [u8; 32],
}

/// What a valid link lets its holder do.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UploadGrant {
    pub key: String,
    pub account_id: Uuid,
    pub expires_at: DateTime<Utc>,
    pub metadata: UploadMetadataInput,
}

fn is_false(value: &bool) -> bool {
    !*value
}

fn truncate_chars(value: String, max_chars: usize) -> String {
    value.chars().take(max_chars).collect()
}

#[derive(Serialize, Deserialize)]
struct Claims {
    k: String,
    a: Uuid,
    e: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    d: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    t: Vec<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    c: bool,
}

impl UploadLinkSigner {
    pub fn new(secret: &[u8]) -> Self {
        let mut hasher = Sha256::new();
        hasher.update(b"blog-upload-link-v1:");
        hasher.update(secret);
        Self {
            key: hasher.finalize().into(),
        }
    }

    /// A token for one key, valid for [`UPLOAD_LINK_TTL_MINUTES`] from `now`.
    pub fn issue(
        &self,
        key: &str,
        account_id: Uuid,
        now: DateTime<Utc>,
    ) -> (String, DateTime<Utc>) {
        self.issue_with_metadata(key, account_id, now, UploadMetadataInput::default())
    }

    /// A token for one key carrying optional prefilled metadata or `classify` flag,
    /// valid for [`UPLOAD_LINK_TTL_MINUTES`] from `now`.
    pub fn issue_with_metadata(
        &self,
        key: &str,
        account_id: Uuid,
        now: DateTime<Utc>,
        metadata: UploadMetadataInput,
    ) -> (String, DateTime<Utc>) {
        let metadata = metadata.normalized();
        let expires_at = now + Duration::minutes(UPLOAD_LINK_TTL_MINUTES);
        let claims = Claims {
            k: key.to_owned(),
            a: account_id,
            e: expires_at.timestamp(),
            at: metadata
                .alt_text
                .map(|value| truncate_chars(value, MAX_ALT_TEXT_CHARS)),
            d: metadata
                .description
                .map(|value| truncate_chars(value, MAX_DESCRIPTION_CHARS)),
            t: metadata.tags,
            c: metadata.classify,
        };
        let payload = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&claims).unwrap_or_default());
        let signature = URL_SAFE_NO_PAD.encode(self.mac(payload.as_bytes()));
        (format!("{payload}.{signature}"), expires_at)
    }

    pub fn verify(&self, token: &str, now: DateTime<Utc>) -> Result<UploadGrant, AppError> {
        let invalid = || AppError::Unauthorized;
        let (payload, signature) = token.split_once('.').ok_or_else(invalid)?;
        let signature = URL_SAFE_NO_PAD.decode(signature).map_err(|_| invalid())?;
        if !constant_time_eq(&signature, &self.mac(payload.as_bytes())) {
            return Err(invalid());
        }
        let claims: Claims = URL_SAFE_NO_PAD
            .decode(payload)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .ok_or_else(invalid)?;
        let expires_at = DateTime::from_timestamp(claims.e, 0).ok_or_else(invalid)?;
        if now >= expires_at {
            return Err(AppError::InvalidInput(
                "this upload link has expired; ask for a new one".to_owned(),
            ));
        }
        Ok(UploadGrant {
            key: claims.k,
            account_id: claims.a,
            expires_at,
            metadata: UploadMetadataInput {
                alt_text: claims.at,
                description: claims.d,
                tags: claims.t,
                classify: claims.c,
            }
            .normalized(),
        })
    }

    fn mac(&self, message: &[u8]) -> [u8; 32] {
        let mut padded = [0u8; BLOCK];
        padded[..self.key.len()].copy_from_slice(&self.key);
        let mut inner = Sha256::new();
        inner.update(padded.map(|byte| byte ^ 0x36));
        inner.update(message);
        let mut outer = Sha256::new();
        outer.update(padded.map(|byte| byte ^ 0x5c));
        outer.update(inner.finalize());
        outer.finalize().into()
    }
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    left.len() == right.len()
        && left
            .iter()
            .zip(right)
            .fold(0u8, |acc, (a, b)| acc | (a ^ b))
            == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hmac_matches_rfc_4231_case_2() {
        // RFC 4231 test case 2 uses a short raw key, so build the signer by hand.
        let mut key = [0u8; 32];
        key[..4].copy_from_slice(b"Jefe");
        let signer = UploadLinkSigner { key };
        let mac = signer.mac(b"what do ya want for nothing?");
        let hex: String = mac.iter().map(|byte| format!("{byte:02x}")).collect();
        assert_eq!(
            hex,
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
    }

    #[test]
    fn issued_link_verifies_until_it_expires() {
        let signer = UploadLinkSigner::new(b"secret");
        let account = Uuid::new_v4();
        let now = Utc::now();
        let (token, expires_at) = signer.issue("blog/hero.jpg", account, now);
        let grant = signer.verify(&token, now).expect("valid");
        assert_eq!(grant.key, "blog/hero.jpg");
        assert_eq!(grant.account_id, account);
        assert_eq!(grant.expires_at.timestamp(), expires_at.timestamp());
        assert!(signer.verify(&token, expires_at).is_err());
    }

    #[test]
    fn tampered_or_foreign_links_are_rejected() {
        let signer = UploadLinkSigner::new(b"secret");
        let now = Utc::now();
        let (token, _) = signer.issue("blog/a.jpg", Uuid::new_v4(), now);
        let (_, other_signature) = signer
            .issue("blog/b.jpg", Uuid::new_v4(), now)
            .0
            .split_once('.')
            .map(|(p, s)| (p.to_owned(), s.to_owned()))
            .expect("token");
        let payload = token.split_once('.').expect("token").0;
        assert!(
            signer
                .verify(&format!("{payload}.{other_signature}"), now)
                .is_err()
        );
        assert!(UploadLinkSigner::new(b"other").verify(&token, now).is_err());
        assert!(signer.verify("garbage", now).is_err());
    }

    #[test]
    fn issued_link_preserves_prefilled_metadata_and_classify_flag() {
        let signer = UploadLinkSigner::new(b"secret");
        let account = Uuid::new_v4();
        let now = Utc::now();

        let (prefilled_token, _) = signer.issue_with_metadata(
            "blog/coast.png",
            account,
            now,
            UploadMetadataInput {
                alt_text: Some("  Coastal cliffs at sunset  ".to_owned()),
                description: Some("Golden sunset light over Pacific cliffs.".to_owned()),
                tags: vec!["Coast".to_owned(), "#Sunset".to_owned(), "coast".to_owned()],
                classify: false,
            },
        );
        let prefilled = signer.verify(&prefilled_token, now).expect("valid");
        assert_eq!(
            prefilled.metadata.alt_text.as_deref(),
            Some("Coastal cliffs at sunset")
        );
        assert_eq!(
            prefilled.metadata.description.as_deref(),
            Some("Golden sunset light over Pacific cliffs.")
        );
        assert_eq!(prefilled.metadata.tags, vec!["coast", "sunset"]);
        assert!(!prefilled.metadata.classify);

        let (classify_token, _) = signer.issue_with_metadata(
            "blog/chart.png",
            account,
            now,
            UploadMetadataInput {
                classify: true,
                ..Default::default()
            },
        );
        let classify = signer.verify(&classify_token, now).expect("valid");
        assert!(classify.metadata.classify);
        assert!(!classify.metadata.has_any_metadata());
    }
}
