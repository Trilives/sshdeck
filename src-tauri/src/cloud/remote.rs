use super::{Target, BACKUPS};
use crate::ssh::sftp::Sftp;
use serde::Serialize;
use uuid::Uuid;

const LIMIT: u64 = 8 * 1024 * 1024;

pub fn valid_name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 180
        && s == s.trim()
        && s != "."
        && s != ".."
        && !s
            .chars()
            .any(|c| c.is_control() || "/\\:*?\"<>|".contains(c))
}

pub fn valid_root(root: &str) -> bool {
    (root.starts_with("~/") || root.starts_with('/'))
        && root.len() <= 1024
        && !root.chars().any(|c| c.is_control() || c == '\\')
        && !root.split('/').any(|c| c == ".." || c == ".")
}

// Resolve ~ via SFTP. Never interpolate user-provided paths into shell commands.
fn root_path(s: &mut Sftp, root: &str, create: bool) -> Result<Option<String>, String> {
    if !valid_root(root) {
        return Err("Use ~/folder or /folder / 请填写远程绝对路径或 ~/目录".into());
    }
    let (mut path, rest) = match root.strip_prefix("~/") {
        Some(rest) => (s.realpath(".")?.trim_end_matches('/').to_owned(), rest),
        None => (String::new(), root),
    };
    for part in rest.split('/').filter(|p| !p.is_empty()) {
        path.push('/');
        path.push_str(part);
        if create {
            s.mkdir(&path)?;
        } else {
            match s.stat(&path)? {
                Some(a) if a.is_dir() => (),
                None => return Ok(None),
                _ => return Err(format!("Not a directory / 不是目录: {path}")),
            }
        }
    }
    if path.is_empty() {
        path.push('/');
    }
    Ok(Some(path))
}

#[derive(Serialize)]
pub struct Listing {
    pub name: String,
    pub head: u32,
    pub modified: u64,
    pub encrypted: bool,
    pub hosts: Option<usize>,
}
pub fn names(s: &mut Sftp, root: &str) -> Result<Vec<Listing>, String> {
    let Some(base) = root_path(s, root, false)? else {
        return Ok(vec![]);
    };
    let mut names = vec![];
    for (name, a) in s.list(&base)? {
        if !a.is_dir() || !valid_name(&name) {
            continue;
        }
        let path = format!("{}/{}", base.trim_end_matches('/'), name);
        let Ok(items) = s.list(&path) else {
            continue;
        };
        let Some((head, modified)) = items
            .into_iter()
            .filter(|(_, a)| a.is_file())
            .filter_map(|(f, a)| sequence(&f).map(|n| (n, a.modified.saturating_mul(1000))))
            .max()
        else {
            continue;
        };
        let latest = format!("{path}/{}", filename(head));
        let bytes = read_file(s, &latest)?;
        let encrypted = super::crypto::encrypted(&bytes);
        let hosts = if encrypted {
            None
        } else {
            super::Snapshot::decode(&bytes, &[])
                .ok()
                .map(|v| v.hosts.len())
        };
        names.push(Listing {
            name,
            head,
            modified,
            encrypted,
            hosts,
        });
    }
    names.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(names)
}

#[derive(Serialize, Clone)]
pub struct Version {
    pub number: u32,
    pub uploaded: u64,
}

fn filename(n: u32) -> String {
    format!("sshdeck-{n:010}.snapshot")
}

fn sequence(name: &str) -> Option<u32> {
    let n = name
        .strip_prefix("sshdeck-")?
        .strip_suffix(".snapshot")?
        .parse()
        .ok()?;
    (n > 0 && name == filename(n)).then_some(n)
}

pub struct Folder {
    path: String,
    pub versions: Vec<Version>,
}

impl Folder {
    pub fn inspect(s: &mut Sftp, t: &Target, create: bool) -> Result<Self, String> {
        if !valid_name(&t.name) {
            return Err("Invalid profile name / 配置名称无效".into());
        }
        let Some(base) = root_path(s, &t.root, create)? else {
            return Ok(Self {
                path: String::new(),
                versions: vec![],
            });
        };
        let path = format!("{}/{}", base.trim_end_matches('/'), t.name);
        if create {
            s.mkdir(&path)?;
        }
        let mut versions = vec![];
        if let Some(a) = s.stat(&path)? {
            if !a.is_dir() {
                return Err("Invalid profile directory / 配置目录无效".into());
            }
            for (name, attrs) in s.list(&path)? {
                if let Some(number) = sequence(&name) {
                    if !attrs.is_file() {
                        return Err("Invalid snapshot".into());
                    }
                    versions.push(Version {
                        number,
                        uploaded: attrs.modified.saturating_mul(1000),
                    });
                }
            }
        }
        versions.sort_by_key(|v| std::cmp::Reverse(v.number));
        Ok(Self { path, versions })
    }

    pub fn head(&self) -> u32 {
        self.versions.first().map_or(0, |v| v.number)
    }

    fn file(&self, n: u32) -> String {
        format!("{}/{}", self.path, filename(n))
    }

    pub fn read(&self, s: &mut Sftp, n: u32) -> Result<Vec<u8>, String> {
        if !self.versions.iter().any(|v| v.number == n) {
            return Err("Version not found / 版本不存在".into());
        }
        read_file(s, &self.file(n))
    }

    /// Each writer publishes the next sequence with non-replacing RENAME.
    /// Two clients starting at the same head cannot overwrite each other.
    pub fn publish(s: &mut Sftp, t: &Target, expected: u32, bytes: &[u8]) -> Result<u32, String> {
        if bytes.len() as u64 > LIMIT {
            return Err("Profile exceeds 8 MiB".into());
        }
        let dir = Self::inspect(s, t, true)?;
        if dir.head() != expected {
            return Err(super::CHANGED.into());
        }
        let n = expected.checked_add(1).ok_or("Version exhausted")?;
        let tmp = format!("{}/.{}.part", dir.path, Uuid::new_v4());
        let handle = s.open(&tmp, true)?;
        let written = s.write_window(&handle, 0, bytes);
        let closed = s.close(&handle);
        let result = (|| {
            written?;
            closed?;
            if read_file(s, &tmp)? != bytes {
                return Err("Verification failed / 上传校验失败".to_string());
            }
            // The previous current revision will become the newest backup.
            for v in dir.versions.iter().skip(BACKUPS) {
                s.remove(&dir.file(v.number))?;
            }
            s.rename(&tmp, &dir.file(n), false)?;
            Ok(n)
        })();
        if result.is_err() {
            let _ = s.remove(&tmp);
        }
        result
    }
}

fn read_file(s: &mut Sftp, path: &str) -> Result<Vec<u8>, String> {
    let attrs = s.stat(path)?.ok_or("Missing snapshot")?;
    if !attrs.is_file() || !(1..=LIMIT).contains(&attrs.size) {
        return Err("Invalid snapshot size".into());
    }
    let handle = s.open(path, false)?;
    let result = s.read_window(&handle, 0, attrs.size as usize);
    let close = s.close(&handle);
    let data = result?;
    close?;
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_dedicated_version_files_and_safe_paths() {
        assert!(valid_name("个人 设备"));
        for name in ["", "..", ".", "a/b", "a\\b", "a\nb", " test"] {
            assert!(!valid_name(name));
        }
        assert!(!valid_root("~/a/../../b"));
        assert!(valid_root("/some folder/ssh"));
        assert_eq!(sequence(&filename(8)), Some(8));
        assert_eq!(sequence("sshdeck-8.snapshot"), None);
        assert_eq!(sequence("config.json"), None);
    }
}
