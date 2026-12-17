//! File encryption is independent of SSH authentication. Only the Windows user
//! who configured sync can recover the locally remembered passphrase.
use base64::{engine::general_purpose::STANDARD, Engine};
use ring::{
    aead, digest, pbkdf2,
    rand::{SecureRandom, SystemRandom},
};
use std::num::NonZeroU32;

const MAGIC: &[u8] = b"SSHDeck-v1\0";
pub fn encrypted(bytes: &[u8]) -> bool {
    bytes.starts_with(MAGIC)
}
const BAD: &str = "Cannot decrypt profile / 同步密码不正确或文件已损坏";

pub fn hash(bytes: &[u8]) -> String {
    STANDARD.encode(digest::digest(&digest::SHA256, bytes))
}

fn key(password: &[u8], salt: &[u8]) -> Result<aead::LessSafeKey, String> {
    let mut raw = [0u8; 32];
    pbkdf2::derive(
        pbkdf2::PBKDF2_HMAC_SHA256,
        NonZeroU32::new(600_000).unwrap(),
        salt,
        password,
        &mut raw,
    );
    let key = aead::UnboundKey::new(&aead::AES_256_GCM, &raw).map_err(|_| BAD)?;
    Ok(aead::LessSafeKey::new(key))
}

pub fn encode(mut data: Vec<u8>, password: &[u8]) -> Result<Vec<u8>, String> {
    if password.is_empty() {
        return Ok(data);
    }
    let mut random = [0u8; 28];
    SystemRandom::new()
        .fill(&mut random)
        .map_err(|_| "Random generator failed")?;
    key(password, &random[..16])?
        .seal_in_place_append_tag(
            aead::Nonce::try_assume_unique_for_key(&random[16..]).map_err(|_| BAD)?,
            aead::Aad::from(MAGIC),
            &mut data,
        )
        .map_err(|_| BAD)?;
    Ok([MAGIC, &random, &data].concat())
}

pub fn decode(bytes: &[u8], password: &[u8]) -> Result<Vec<u8>, String> {
    let Some(payload) = bytes.strip_prefix(MAGIC) else {
        if !password.is_empty() {
            return Err("Unencrypted profile / 该配置未加密，请关闭加密或换个名称".into());
        }
        return Ok(bytes.to_vec());
    };
    if password.is_empty() || payload.len() < 44 {
        return Err(BAD.into());
    }
    let mut data = payload[28..].to_vec();
    let plain = key(password, &payload[..16])?
        .open_in_place(
            aead::Nonce::try_assume_unique_for_key(&payload[16..28]).map_err(|_| BAD)?,
            aead::Aad::from(MAGIC),
            &mut data,
        )
        .map_err(|_| BAD)?;
    Ok(plain.to_vec())
}

#[cfg(windows)]
pub fn protect(input: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        },
    };
    if input.is_empty() {
        return Ok(vec![]);
    }
    let blob = CRYPT_INTEGER_BLOB {
        cbData: input.len() as u32,
        pbData: input.as_ptr().cast_mut(),
    };
    let mut out = CRYPT_INTEGER_BLOB::default();
    // DPAPI owns the returned allocation until LocalFree. No interactive prompt
    // is permitted on the background worker.
    unsafe {
        let ok = if encrypt {
            CryptProtectData(
                &blob,
                null(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        } else {
            CryptUnprotectData(
                &blob,
                null_mut(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        if ok == 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let data = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        LocalFree(out.pbData.cast());
        Ok(data)
    }
}

#[cfg(not(windows))]
pub fn protect(input: &[u8], _: bool) -> Result<Vec<u8>, String> {
    if input.is_empty() {
        Ok(vec![])
    } else {
        Err("Password storage requires Windows.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn encrypted_round_trip_and_tamper_check() {
        let mut data = encode(b"example".to_vec(), b"password").unwrap();
        assert_eq!(decode(&data, b"password").unwrap(), b"example");
        assert!(decode(&data, b"").is_err());
        assert!(decode(&data, b"other").is_err());
        *data.last_mut().unwrap() ^= 1;
        assert!(decode(&data, b"password").is_err());
        assert!(decode(b"{}", b"password").is_err());
    }
    #[cfg(windows)]
    #[test]
    fn windows_protected_password_round_trip() {
        let data = protect(b"secret", true).unwrap();
        assert_ne!(data, b"secret");
        assert_eq!(protect(&data, false).unwrap(), b"secret");
    }
}
