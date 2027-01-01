//! Pure-Rust RFC 8032 Ed25519 verification (and canonical seed signing for offline/test tooling)
//! built strictly over `sha2::Sha512` with zero additional crate dependencies.

use sha2::{Digest, Sha512};

type Gf = [i64; 16];

const GF0: Gf = [0; 16];
const GF1: Gf = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

const D: Gf = [
    0x78a3, 0x1359, 0x4dca, 0x75eb, 0xd8ab, 0x4141, 0x0a4d, 0x0070, 0xe898, 0x7779, 0x4079, 0x8cc7,
    0xfe73, 0x2b6f, 0x6cee, 0x5203,
];
const D2: Gf = [
    0xf159, 0x26b2, 0x9b94, 0xebd6, 0xb156, 0x8283, 0x149a, 0x00e0, 0xd130, 0xeef3, 0x80f2, 0x198e,
    0xfce7, 0x56df, 0xd9dc, 0x2406,
];
const X: Gf = [
    0xd51a, 0x8f25, 0x2d60, 0xc956, 0xa7b2, 0x9525, 0xc760, 0x692c, 0xdc5c, 0xfdd6, 0xe231, 0xc0a4,
    0x53fe, 0xcd6e, 0x36d3, 0x2169,
];
const Y: Gf = [
    0x6658, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666,
    0x6666, 0x6666, 0x6666, 0x6666,
];
const I: Gf = [
    0xa0b0, 0x4a0e, 0x1b27, 0xc4ee, 0xe478, 0xad2f, 0x1806, 0x2f43, 0xd7a7, 0x3dfb, 0x0099, 0x2b4d,
    0xdf0b, 0x4fc1, 0x2480, 0x2b83,
];

/// Group order L of Curve25519's prime-order subgroup in little-endian byte order.
const L_BYTES: [u8; 32] = [
    0xed, 0xd3, 0xf5, 0x5c, 0x1a, 0x63, 0x12, 0x58, 0xd6, 0x9c, 0xf7, 0xa2, 0xde, 0xf9, 0xde, 0x14,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10,
];

const L_U64: [u64; 32] = [
    0xed, 0xd3, 0xf5, 0x5c, 0x1a, 0x63, 0x12, 0x58, 0xd6, 0x9c, 0xf7, 0xa2, 0xde, 0xf9, 0xde, 0x14,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x10,
];

fn car25519(o: &mut Gf) {
    for i in 0..16 {
        o[i] += 1 << 16;
        let c = o[i] >> 16;
        o[(i + 1) * usize::from(i < 15)] += c - 1 + 37 * (c - 1) * i64::from(i == 15);
        o[i] -= c << 16;
    }
}

fn sel25519(p: &mut Gf, q: &mut Gf, b: i64) {
    let c = !(b - 1);
    for i in 0..16 {
        let t = c & (p[i] ^ q[i]);
        p[i] ^= t;
        q[i] ^= t;
    }
}

fn gf_add(a: &Gf, b: &Gf) -> Gf {
    let mut o = [0i64; 16];
    for i in 0..16 {
        o[i] = a[i] + b[i];
    }
    o
}

fn gf_sub(a: &Gf, b: &Gf) -> Gf {
    let mut o = [0i64; 16];
    for i in 0..16 {
        o[i] = a[i] - b[i];
    }
    o
}

fn gf_mul(a: &Gf, b: &Gf) -> Gf {
    let mut t = [0i64; 31];
    for i in 0..16 {
        for j in 0..16 {
            t[i + j] += a[i] * b[j];
        }
    }
    for i in 0..15 {
        t[i] += 38 * t[i + 16];
    }
    let mut o = [0i64; 16];
    o.copy_from_slice(&t[..16]);
    car25519(&mut o);
    car25519(&mut o);
    o
}

fn gf_sq(a: &Gf) -> Gf {
    gf_mul(a, a)
}

fn pack25519(n: &Gf) -> [u8; 32] {
    let mut t = *n;
    car25519(&mut t);
    car25519(&mut t);
    car25519(&mut t);
    let mut m = [0i64; 16];
    for _ in 0..2 {
        m[0] = t[0] - 0xffed;
        for i in 1..15 {
            m[i] = t[i] - 0xffff - ((m[i - 1] >> 16) & 1);
            m[i - 1] &= 0xffff;
        }
        m[15] = t[15] - 0x7fff - ((m[14] >> 16) & 1);
        let b = (m[15] >> 16) & 1;
        m[14] &= 0xffff;
        sel25519(&mut t, &mut m, 1 - b);
    }
    let mut o = [0u8; 32];
    for i in 0..16 {
        o[2 * i] = (t[i] & 0xff) as u8;
        o[2 * i + 1] = (t[i] >> 8) as u8;
    }
    o
}

fn neq25519(a: &Gf, b: &Gf) -> bool {
    pack25519(a) != pack25519(b)
}

fn par25519(a: &Gf) -> u8 {
    pack25519(a)[0] & 1
}

fn unpack25519(n: &[u8; 32]) -> Gf {
    let mut o = [0i64; 16];
    for i in 0..16 {
        o[i] = i64::from(n[2 * i]) + (i64::from(n[2 * i + 1]) << 8);
    }
    o[15] &= 0x7fff;
    o
}

fn inv25519(i: &Gf) -> Gf {
    let mut c = *i;
    for a in (0..=253).rev() {
        c = gf_sq(&c);
        if a != 2 && a != 4 {
            c = gf_mul(&c, i);
        }
    }
    c
}

fn pow2523(i: &Gf) -> Gf {
    let mut c = *i;
    for a in (0..=250).rev() {
        c = gf_sq(&c);
        if a != 1 {
            c = gf_mul(&c, i);
        }
    }
    c
}

type ExtPoint = [Gf; 4];

fn cswap(p: &mut ExtPoint, q: &mut ExtPoint, b: u8) {
    for i in 0..4 {
        sel25519(&mut p[i], &mut q[i], i64::from(b));
    }
}

fn add(p: &mut ExtPoint, q: &ExtPoint) {
    let a = gf_sub(&p[1], &p[0]);
    let t = gf_sub(&q[1], &q[0]);
    let a = gf_mul(&a, &t);
    let b = gf_add(&p[0], &p[1]);
    let t = gf_add(&q[0], &q[1]);
    let b = gf_mul(&b, &t);
    let c = gf_mul(&p[3], &q[3]);
    let c = gf_mul(&c, &D2);
    let d = gf_mul(&p[2], &q[2]);
    let d = gf_add(&d, &d);
    let e = gf_sub(&b, &a);
    let f = gf_sub(&d, &c);
    let g = gf_add(&d, &c);
    let h = gf_add(&b, &a);
    p[0] = gf_mul(&e, &f);
    p[1] = gf_mul(&h, &g);
    p[2] = gf_mul(&g, &f);
    p[3] = gf_mul(&e, &h);
}

fn pack(p: &ExtPoint) -> [u8; 32] {
    let zi = inv25519(&p[2]);
    let tx = gf_mul(&p[0], &zi);
    let ty = gf_mul(&p[1], &zi);
    let mut r = pack25519(&ty);
    r[31] ^= par25519(&tx) << 7;
    r
}

fn scalarmult(q: &ExtPoint, s: &[u8; 32]) -> ExtPoint {
    let mut p = [GF0, GF1, GF1, GF0];
    let mut q_mut = *q;
    for i in (0..=255).rev() {
        let b = (s[i >> 3] >> (i & 7)) & 1;
        cswap(&mut p, &mut q_mut, b);
        add(&mut q_mut, &p);
        let mut p_double = p;
        add(&mut p, &p_double);
        // keep Rust borrow checker clean by explicitly doubling `p` with copy
        let _ = &mut p_double;
        cswap(&mut p, &mut q_mut, b);
    }
    p
}

fn scalarbase(s: &[u8; 32]) -> ExtPoint {
    let q = [X, Y, GF1, gf_mul(&X, &Y)];
    scalarmult(&q, s)
}

fn unpackneg(p: &[u8; 32]) -> Result<ExtPoint, String> {
    let mut r = [GF0, unpack25519(p), GF1, GF0];
    // Canonical coordinate check per RFC 8032 §5.1.7: encoded y without sign bit must equal canonical mod p
    let mut canonical_check = pack25519(&r[1]);
    canonical_check[31] |= p[31] & 0x80;
    if canonical_check != *p {
        return Err("ED25519_NON_CANONICAL_POINT: y coordinate >= p".to_string());
    }

    let t = gf_sq(&r[1]);
    let mut chk = gf_mul(&t, &D);
    let num = gf_sub(&t, &GF1);
    let den = gf_add(&chk, &GF1);

    let mut den2 = gf_sq(&den);
    let mut den4 = gf_sq(&den2);
    let den6 = gf_mul(&den4, &den2);
    let t2 = gf_mul(&den6, &num);
    let t3 = gf_mul(&t2, &den);

    r[0] = pow2523(&t3);
    r[0] = gf_mul(&r[0], &num);
    r[0] = gf_mul(&r[0], &den);
    r[0] = gf_mul(&r[0], &den);
    r[0] = gf_mul(&r[0], &den);
    let _ = (&mut den2, &mut den4);

    chk = gf_sq(&r[0]);
    chk = gf_mul(&chk, &den);
    if neq25519(&chk, &num) {
        r[0] = gf_mul(&r[0], &I);
    }

    chk = gf_sq(&r[0]);
    chk = gf_mul(&chk, &den);
    if neq25519(&chk, &num) {
        return Err("ED25519_INVALID_POINT: point not on curve".to_string());
    }

    if par25519(&r[0]) == (p[31] >> 7) {
        r[0] = gf_sub(&GF0, &r[0]);
    }
    r[3] = gf_mul(&r[0], &r[1]);
    Ok(r)
}

fn mod_l(r: &mut [u8; 32], x: &mut [i64; 64]) {
    for i in (32..=63).rev() {
        let mut carry = 0i64;
        for j in (i - 32)..(i - 12) {
            x[j] += carry - 16 * x[i] * (L_U64[j - (i - 32)] as i64);
            carry = (x[j] + 128) >> 8;
            x[j] -= carry << 8;
        }
        x[i - 12] += carry;
        x[i] = 0;
    }
    let mut carry = 0i64;
    for j in 0..32 {
        x[j] += carry - (x[31] >> 4) * (L_U64[j] as i64);
        carry = x[j] >> 8;
        x[j] &= 255;
    }
    for j in 0..32 {
        x[j] -= carry * (L_U64[j] as i64);
    }
    for i in 0..32 {
        x[i + 1] += x[i] >> 8;
        r[i] = (x[i] & 255) as u8;
    }
}

fn reduce(h: &[u8; 64]) -> [u8; 32] {
    let mut x = [0i64; 64];
    for i in 0..64 {
        x[i] = i64::from(h[i]);
    }
    let mut r = [0u8; 32];
    mod_l(&mut r, &mut x);
    r
}

fn is_canonical_scalar_lt_l(s: &[u8]) -> bool {
    if s.len() != 32 {
        return false;
    }
    for i in (0..32).rev() {
        if s[i] < L_BYTES[i] {
            return true;
        }
        if s[i] > L_BYTES[i] {
            return false;
        }
    }
    false
}

fn constant_time_eq_32(a: &[u8; 32], b: &[u8; 32]) -> bool {
    let mut diff = 0u8;
    for i in 0..32 {
        diff |= a[i] ^ b[i];
    }
    diff == 0
}

/// Derives the 32-byte Ed25519 public key from a 32-byte secret seed per RFC 8032 §5.1.5.
pub fn derive_public_key_from_seed(seed: &[u8; 32]) -> [u8; 32] {
    let digest: [u8; 64] = Sha512::digest(seed).into();
    let mut scalar = [0u8; 32];
    scalar.copy_from_slice(&digest[..32]);
    scalar[0] &= 248;
    scalar[31] &= 127;
    scalar[31] |= 64;
    pack(&scalarbase(&scalar))
}

/// Signs `message` deterministically with a 32-byte RFC 8032 Ed25519 seed.
pub fn sign_ed25519_seed(seed: &[u8; 32], message: &[u8]) -> [u8; 64] {
    let d: [u8; 64] = Sha512::digest(seed).into();
    let mut scalar = [0u8; 32];
    scalar.copy_from_slice(&d[..32]);
    scalar[0] &= 248;
    scalar[31] &= 127;
    scalar[31] |= 64;
    let pk = pack(&scalarbase(&scalar));

    let mut r_hasher = Sha512::new();
    r_hasher.update(&d[32..64]);
    r_hasher.update(message);
    let r_digest: [u8; 64] = r_hasher.finalize().into();
    let r = reduce(&r_digest);
    let cap_r = pack(&scalarbase(&r));

    let mut k_hasher = Sha512::new();
    k_hasher.update(cap_r);
    k_hasher.update(pk);
    k_hasher.update(message);
    let k_digest: [u8; 64] = k_hasher.finalize().into();
    let h = reduce(&k_digest);

    let mut x = [0i64; 64];
    for i in 0..32 {
        x[i] = i64::from(r[i]);
    }
    for i in 0..32 {
        for j in 0..32 {
            x[i + j] += i64::from(h[i]) * i64::from(scalar[j]);
        }
    }
    let mut s = [0u8; 32];
    mod_l(&mut s, &mut x);

    let mut sig = [0u8; 64];
    sig[..32].copy_from_slice(&cap_r);
    sig[32..].copy_from_slice(&s);
    sig
}

/// Verifies an RFC 8032 Ed25519 signature strictly: enforces canonical S < L, valid curve point A,
/// and exact match between R and [S]B - [h]A.
pub fn verify_ed25519_signature(
    public_key: &[u8; 32],
    message: &[u8],
    signature: &[u8; 64],
) -> Result<(), String> {
    if !is_canonical_scalar_lt_l(&signature[32..64]) {
        return Err("ED25519_MALLEABLE_SCALAR: signature S >= group order L".to_string());
    }
    let mut r_bytes = [0u8; 32];
    r_bytes.copy_from_slice(&signature[..32]);
    let _ = unpackneg(&r_bytes)?;

    let neg_a = unpackneg(public_key)?;

    let mut hasher = Sha512::new();
    hasher.update(r_bytes);
    hasher.update(public_key);
    hasher.update(message);
    let digest: [u8; 64] = hasher.finalize().into();
    let h = reduce(&digest);

    let mut s = [0u8; 32];
    s.copy_from_slice(&signature[32..64]);

    let mut p = scalarmult(&neg_a, &h);
    let q = scalarbase(&s);
    add(&mut p, &q);
    let check_r = pack(&p);

    if !constant_time_eq_32(&r_bytes, &check_r) {
        return Err("ED25519_SIGNATURE_INVALID: signature verification failed".to_string());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn decode_hex(s: &str) -> Vec<u8> {
        hex::decode(s).expect("valid hex")
    }

    #[test]
    fn rfc8032_section_7_1_test_vectors_1_2_3_and_negative_checks() {
        // RFC 8032 §7.1 Test Vector 1 (empty message)
        let sk1: [u8; 32] =
            decode_hex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60")
                .try_into()
                .unwrap();
        let pk1: [u8; 32] =
            decode_hex("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a")
                .try_into()
                .unwrap();
        let sig1: [u8; 64] = decode_hex(
            "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155\
             5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b",
        )
        .try_into()
        .unwrap();
        assert_eq!(derive_public_key_from_seed(&sk1), pk1);
        assert_eq!(sign_ed25519_seed(&sk1, b""), sig1);
        assert!(verify_ed25519_signature(&pk1, b"", &sig1).is_ok());

        // RFC 8032 §7.1 Test Vector 2 (1-byte message 0x72)
        let sk2: [u8; 32] =
            decode_hex("4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb")
                .try_into()
                .unwrap();
        let pk2: [u8; 32] =
            decode_hex("3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c")
                .try_into()
                .unwrap();
        let sig2: [u8; 64] = decode_hex(
            "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da\
             085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00",
        )
        .try_into()
        .unwrap();
        assert_eq!(derive_public_key_from_seed(&sk2), pk2);
        assert_eq!(sign_ed25519_seed(&sk2, &[0x72]), sig2);
        assert!(verify_ed25519_signature(&pk2, &[0x72], &sig2).is_ok());

        // RFC 8032 §7.1 Test Vector 3 (2-byte message 0xaf82)
        let sk3: [u8; 32] =
            decode_hex("c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7")
                .try_into()
                .unwrap();
        let pk3: [u8; 32] =
            decode_hex("fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025")
                .try_into()
                .unwrap();
        let sig3: [u8; 64] = decode_hex(
            "6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac\
             18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a",
        )
        .try_into()
        .unwrap();
        assert_eq!(derive_public_key_from_seed(&sk3), pk3);
        assert_eq!(sign_ed25519_seed(&sk3, &[0xaf, 0x82]), sig3);
        assert!(verify_ed25519_signature(&pk3, &[0xaf, 0x82], &sig3).is_ok());

        // Negative controls: mutated message, flipped signature bit, wrong key, non-canonical S >= L
        assert!(verify_ed25519_signature(&pk2, &[0x73], &sig2).is_err());
        assert!(verify_ed25519_signature(&pk1, &[0x72], &sig2).is_err());
        let mut flipped = sig3;
        flipped[17] ^= 0x01;
        assert!(verify_ed25519_signature(&pk3, &[0xaf, 0x82], &flipped).is_err());

        let mut malleable = sig1;
        malleable[32..64].copy_from_slice(&L_BYTES);
        assert!(verify_ed25519_signature(&pk1, b"", &malleable)
            .unwrap_err()
            .contains("ED25519_MALLEABLE_SCALAR"));
    }
}
