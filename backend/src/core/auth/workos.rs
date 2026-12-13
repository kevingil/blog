use async_trait::async_trait;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::error::AppError;

/// How long a signed OAuth `state` value stays acceptable.
pub const OAUTH_STATE_TTL_SECONDS: i64 = 10 * 60;

/// Profile returned by WorkOS after a code exchange. `email_verified` is the
/// provider flag. Callers must not invent it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkosIdentity {
    pub user_id: String,
    pub email: String,
    pub email_verified: bool,
    pub first_name: Option<String>,
    pub last_name: Option<String>,
}

/// WorkOS AuthKit. The HTTP client is the production implementation. Tests
/// supply a fake so the suite never calls `api.workos.com`.
#[async_trait]
pub trait WorkosAuthenticator: Send + Sync {
    fn authorization_url(&self, provider: &str) -> Result<String, AppError>;
    fn verify_state(&self, state: &str) -> Result<(), AppError>;
    async fn exchange_code(
        &self,
        code: &str,
        user_agent: Option<&str>,
    ) -> Result<WorkosIdentity, AppError>;
}

/// `v1.{exp}.{nonce}.{hmac}`. The mac covers the first three parts.
pub fn sign_oauth_state(secret: &[u8], now: i64) -> Result<String, AppError> {
    if secret.is_empty() {
        return Err(AppError::InvalidInput(
            "cookie secret must not be empty".to_owned(),
        ));
    }
    let expires_at = now
        .checked_add(OAUTH_STATE_TTL_SECONDS)
        .ok_or_else(|| AppError::internal("oauth state expiry overflowed"))?;
    let nonce = Uuid::new_v4().simple().to_string();
    let payload = format!("v1.{expires_at}.{nonce}");
    let mac = hmac_sha256(secret, payload.as_bytes());
    Ok(format!("{payload}.{}", hex::encode(mac)))
}

pub fn verify_oauth_state(secret: &[u8], state: &str, now: i64) -> Result<(), AppError> {
    if secret.is_empty() || state.len() > 180 || !state.is_ascii() {
        return Err(AppError::Unauthorized);
    }
    let mut parts = state.split('.');
    let version = parts.next();
    let exp = parts.next();
    let nonce = parts.next();
    let mac = parts.next();
    if parts.next().is_some() || version != Some("v1") {
        return Err(AppError::Unauthorized);
    }
    let (Some(exp), Some(nonce), Some(mac)) = (exp, nonce, mac) else {
        return Err(AppError::Unauthorized);
    };
    if nonce.len() != 32 || !nonce.chars().all(|character| character.is_ascii_hexdigit()) {
        return Err(AppError::Unauthorized);
    }
    let payload = format!("v1.{exp}.{nonce}");
    let expected = hmac_sha256(secret, payload.as_bytes());
    let Ok(given) = hex::decode(mac) else {
        return Err(AppError::Unauthorized);
    };
    if !constant_time_eq(&expected, &given) {
        return Err(AppError::Unauthorized);
    }
    let expires_at: i64 = exp.parse().map_err(|_| AppError::Unauthorized)?;
    if expires_at <= now {
        return Err(AppError::Unauthorized);
    }
    Ok(())
}

fn hmac_sha256(key: &[u8], message: &[u8]) -> [u8; 32] {
    const BLOCK: usize = 64;
    let mut key_block = [0u8; BLOCK];
    if key.len() > BLOCK {
        let digest = Sha256::digest(key);
        key_block[..digest.len()].copy_from_slice(&digest);
    } else {
        key_block[..key.len()].copy_from_slice(key);
    }
    let mut inner_pad = [0u8; BLOCK];
    let mut outer_pad = [0u8; BLOCK];
    for index in 0..BLOCK {
        inner_pad[index] = key_block[index] ^ 0x36;
        outer_pad[index] = key_block[index] ^ 0x5c;
    }
    let mut inner = Sha256::new();
    inner.update(inner_pad);
    inner.update(message);
    let inner_hash = inner.finalize();
    let mut outer = Sha256::new();
    outer.update(outer_pad);
    outer.update(inner_hash);
    let digest = outer.finalize();
    let mut mac = [0u8; 32];
    mac.copy_from_slice(&digest);
    mac
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    let mut difference = 0u8;
    for (left_byte, right_byte) in left.iter().zip(right.iter()) {
        difference |= left_byte ^ right_byte;
    }
    difference == 0
}

#[cfg(test)]
mod tests {
    use super::{hmac_sha256, sign_oauth_state, verify_oauth_state};
    use crate::error::AppError;

    #[test]
    fn hmac_sha256_matches_rfc_4231_case_1() {
        let key = [0x0bu8; 20];
        let mac = hmac_sha256(&key, b"Hi There");
        assert_eq!(
            hex::encode(mac),
            "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7"
        );
    }

    #[test]
    fn oauth_state_rejects_a_tampered_or_expired_value() {
        let secret = b"test-cookie-secret-value";
        let state = sign_oauth_state(secret, 1_700_000_000).expect("state");
        assert!(verify_oauth_state(secret, &state, 1_700_000_000).is_ok());
        assert!(matches!(
            verify_oauth_state(secret, &state, 1_700_000_000 + 10 * 60),
            Err(AppError::Unauthorized)
        ));
        let mut tampered = state.into_bytes();
        let last = tampered.len() - 1;
        tampered[last] = if tampered[last] == b'a' { b'b' } else { b'a' };
        let tampered = String::from_utf8(tampered).expect("ascii state");
        assert!(matches!(
            verify_oauth_state(secret, &tampered, 1_700_000_000),
            Err(AppError::Unauthorized)
        ));
    }
}
