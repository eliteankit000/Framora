//! Signed Tier-1 Tool Manifest verification (`Ed25519`), target architecture enforcement,
//! and signed revocation checks for J-04.

use crate::ed25519::{derive_public_key_from_seed, sign_ed25519_seed, verify_ed25519_signature};
use serde::{Deserialize, Serialize};

const MANIFEST_DOMAIN_PREFIX: &[u8] = b"FRAMORA-TIER1-MANIFEST-V1\n";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrustedManifestKey {
    pub key_id: String,
    pub public_key_hex: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignedRevocationEntry {
    pub tool_id: String,
    #[serde(default)]
    pub version: Option<String>,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignedManifestToolEntry {
    pub tool_id: String,
    pub version: String,
    pub arch: String,
    pub publisher: String,
    pub license: String,
    #[serde(default)]
    pub license_tier: Option<String>,
    pub source_url: String,
    pub sha256: String,
    #[serde(default)]
    pub size_bytes: Option<u64>,
    #[serde(default)]
    pub relative_exe_path: Option<String>,
    #[serde(default)]
    pub smoke_args: Vec<String>,
    #[serde(default)]
    pub revoked: bool,
    #[serde(default)]
    pub revocation_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tier1SignedManifest {
    pub schema_version: u32,
    pub manifest_id: String,
    pub published_at: String,
    pub key_id: String,
    pub signature_alg: String,
    pub signature_hex: String,
    pub tools: Vec<SignedManifestToolEntry>,
    #[serde(default)]
    pub revoked_tools: Vec<SignedRevocationEntry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CanonicalSignedManifestPayload<'a> {
    schema_version: u32,
    manifest_id: &'a str,
    published_at: &'a str,
    key_id: &'a str,
    signature_alg: &'a str,
    tools: &'a [SignedManifestToolEntry],
    revoked_tools: &'a [SignedRevocationEntry],
}

pub fn expected_target_arch() -> &'static str {
    if cfg!(all(target_os = "windows", target_arch = "x86_64")) {
        "windows-x86_64"
    } else if cfg!(all(target_os = "windows", target_arch = "aarch64")) {
        "windows-aarch64"
    } else {
        concat!("other-", "unknown")
    }
}

pub fn canonical_manifest_signing_bytes(manifest: &Tier1SignedManifest) -> Result<Vec<u8>, String> {
    let payload = CanonicalSignedManifestPayload {
        schema_version: manifest.schema_version,
        manifest_id: &manifest.manifest_id,
        published_at: &manifest.published_at,
        key_id: &manifest.key_id,
        signature_alg: &manifest.signature_alg,
        tools: &manifest.tools,
        revoked_tools: &manifest.revoked_tools,
    };
    let json = serde_json::to_vec(&payload)
        .map_err(|e| format!("Failed serializing canonical manifest payload: {e}"))?;
    let mut out = Vec::with_capacity(MANIFEST_DOMAIN_PREFIX.len() + json.len());
    out.extend_from_slice(MANIFEST_DOMAIN_PREFIX);
    out.extend_from_slice(&json);
    Ok(out)
}

/// Signs a `Tier1SignedManifest` with a 32-byte Ed25519 seed (used by test harnesses & release tooling)
/// and returns its corresponding `TrustedManifestKey` public key record.
pub fn sign_manifest_with_seed(
    manifest: &mut Tier1SignedManifest,
    key_id: &str,
    seed: &[u8; 32],
) -> Result<TrustedManifestKey, String> {
    manifest.schema_version = 1;
    manifest.key_id = key_id.to_string();
    manifest.signature_alg = "ed25519".to_string();
    let msg = canonical_manifest_signing_bytes(manifest)?;
    let sig = sign_ed25519_seed(seed, &msg);
    manifest.signature_hex = hex::encode(sig);
    let pk = derive_public_key_from_seed(seed);
    Ok(TrustedManifestKey {
        key_id: key_id.to_string(),
        public_key_hex: hex::encode(pk),
    })
}

/// Verifies manifest schema, algorithm, pinned public key lookup, and Ed25519 signature fail-closed.
pub fn verify_signed_manifest<'a>(
    manifest: &Tier1SignedManifest,
    trusted_keys: &'a [TrustedManifestKey],
) -> Result<&'a TrustedManifestKey, String> {
    if manifest.schema_version != 1 {
        return Err(format!(
            "MANIFEST_SIGNATURE_INVALID: unsupported schemaVersion={}",
            manifest.schema_version
        ));
    }
    if manifest.signature_alg != "ed25519" {
        return Err(format!(
            "MANIFEST_SIGNATURE_INVALID: unsupported signatureAlg='{}'",
            manifest.signature_alg
        ));
    }
    if manifest.manifest_id.trim().is_empty() || manifest.published_at.trim().is_empty() {
        return Err(
            "MANIFEST_SIGNATURE_INVALID: manifestId and publishedAt must be non-empty".to_string(),
        );
    }
    let key = trusted_keys
        .iter()
        .find(|k| k.key_id == manifest.key_id)
        .ok_or_else(|| {
            format!(
                "MANIFEST_SIGNATURE_INVALID: untrusted or unknown keyId '{}'",
                manifest.key_id
            )
        })?;

    let pk_vec = hex::decode(key.public_key_hex.trim()).map_err(|_| {
        format!(
            "MANIFEST_SIGNATURE_INVALID: invalid public key hex for keyId '{}'",
            key.key_id
        )
    })?;
    let pk: [u8; 32] = pk_vec.try_into().map_err(|_| {
        format!(
            "MANIFEST_SIGNATURE_INVALID: public key for '{}' must be 32 bytes",
            key.key_id
        )
    })?;

    let sig_vec = hex::decode(manifest.signature_hex.trim()).map_err(|_| {
        "MANIFEST_SIGNATURE_INVALID: signatureHex is not valid hexadecimal".to_string()
    })?;
    let sig: [u8; 64] = sig_vec
        .try_into()
        .map_err(|_| "MANIFEST_SIGNATURE_INVALID: signatureHex must be 64 bytes".to_string())?;

    let msg = canonical_manifest_signing_bytes(manifest)?;
    verify_ed25519_signature(&pk, &msg, &sig)
        .map_err(|e| format!("MANIFEST_SIGNATURE_INVALID: {e}"))?;
    Ok(key)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_tampered_payload_unknown_key_and_accepts_valid_ed25519_manifest() {
        let seed = [0x42u8; 32];
        let mut manifest = Tier1SignedManifest {
            schema_version: 1,
            manifest_id: "tier1-test-2026-12".to_string(),
            published_at: "2026-12-31T00:00:00Z".to_string(),
            key_id: String::new(),
            signature_alg: String::new(),
            signature_hex: String::new(),
            tools: vec![SignedManifestToolEntry {
                tool_id: "ffmpeg-lgpl".to_string(),
                version: "8.1.4".to_string(),
                arch: expected_target_arch().to_string(),
                publisher: "BtbN / FFmpeg".to_string(),
                license: "LGPL-3.0-or-later".to_string(),
                license_tier: Some("lgpl".to_string()),
                source_url: "https://127.0.0.1:8443/ffmpeg.zip".to_string(),
                sha256: "fb5cfaaae79a99030c4f906d8b58b6107213960c9cedafc9a9ab60fc9aeeacab"
                    .to_string(),
                size_bytes: Some(83_278_283),
                relative_exe_path: Some("bin/ffmpeg.exe".to_string()),
                smoke_args: vec!["-version".to_string()],
                revoked: false,
                revocation_reason: None,
            }],
            revoked_tools: vec![],
        };

        let key = sign_manifest_with_seed(&mut manifest, "framora-test-k1", &seed).unwrap();
        assert!(verify_signed_manifest(&manifest, std::slice::from_ref(&key)).is_ok());

        // Unknown key must fail closed
        assert!(verify_signed_manifest(&manifest, &[])
            .unwrap_err()
            .contains("untrusted or unknown keyId"));

        // Tampering any field (e.g. sha256 or source_url) invalidates Ed25519 signature immediately
        let mut tampered = manifest.clone();
        tampered.tools[0].sha256 = "0".repeat(64);
        assert!(
            verify_signed_manifest(&tampered, std::slice::from_ref(&key))
                .unwrap_err()
                .contains("MANIFEST_SIGNATURE_INVALID")
        );

        let mut tampered_url = manifest.clone();
        tampered_url.tools[0].source_url = "https://evil.example/ffmpeg.zip".to_string();
        assert!(verify_signed_manifest(&tampered_url, &[key])
            .unwrap_err()
            .contains("MANIFEST_SIGNATURE_INVALID"));
    }
}
