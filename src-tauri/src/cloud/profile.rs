use super::crypto;
use crate::model::Host;
use crate::validate::{hostname_chars_ok, validate_forward, validate_host_connection};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use uuid::Uuid;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub schema: u8,
    pub modified: i64,
    pub device: String,
    pub hosts: Vec<Host>,
}

pub fn portable(hosts: &[Host]) -> Vec<Host> {
    let mut copy = hosts.to_vec();
    for h in &mut copy {
        h.identity_file.clear();
        h.extra_options.clear();
        for f in &mut h.forwards {
            f.last_activity_at = None;
        }
    }
    copy
}

pub fn signature(hosts: &[Host]) -> String {
    let mut copy = portable(hosts);
    for h in &mut copy {
        h.updated_at = 0;
        // The vector already encodes manual order. Startup compacts gaps left
        // by deletions, which must not turn into a new version.
        h.manual_order = None;
        // Forward display order tracks usage on each device.
        h.forwards.sort_by(|a, b| a.id.cmp(&b.id));
    }
    crypto::hash(&serde_json::to_vec(&copy).expect("serializable hosts"))
}

pub fn binding(h: &Host) -> String {
    crypto::hash(
        &serde_json::to_vec(&(
            &h.ssh_host,
            &h.ssh_port,
            &h.ssh_user,
            &h.proxy_jump,
            &h.identity_file,
            &h.extra_options,
        ))
        .unwrap(),
    )
}

fn safe_host(s: &str) -> bool {
    !s.starts_with('-') && s == s.trim() && hostname_chars_ok(s)
}

pub fn validate(hosts: &[Host]) -> Result<(), String> {
    let mut ids = HashSet::new();
    if hosts.is_empty() {
        return Err("Empty profile / 配置为空".into());
    }
    for h in hosts {
        validate_host_connection(h)?;
        if Uuid::parse_str(&h.id).is_err()
            || !ids.insert(&h.id)
            || !safe_host(&h.ssh_host)
            || h.ssh_user.starts_with('-')
            || h.ssh_user
                .chars()
                .any(|c| !c.is_alphanumeric() && !"_.-\\+".contains(c))
            || h.proxy_jump.split(',').any(|s| {
                s.starts_with('-')
                    || s.chars()
                        .any(|c| !c.is_ascii_alphanumeric() && !"@._-:[]%+".contains(c))
            })
            || !h.extra_options.is_empty()
            || !h.identity_file.is_empty()
        {
            return Err(format!("Invalid host / 主机参数无效: {}", h.name));
        }
        for f in &h.forwards {
            validate_forward(f)?;
            if Uuid::parse_str(&f.id).is_err()
                || !ids.insert(&f.id)
                || !safe_host(&f.bind_host)
                || !safe_host(&f.target_host)
            {
                return Err(format!("Invalid forward / 转发参数无效: {}", f.name));
            }
        }
    }
    Ok(())
}

impl Snapshot {
    pub fn decode(bytes: &[u8], password: &[u8]) -> Result<Self, String> {
        let doc: Self = serde_json::from_slice(&crypto::decode(bytes, password)?)
            .map_err(|e| format!("Invalid snapshot / 无效配置: {e}"))?;
        if doc.schema != 1
            || doc.modified <= 0
            || doc.modified > crate::util::now_millis() + 86_400_000
        {
            return Err("Invalid version or clock / 版本或时间无效".into());
        }
        validate(&doc.hosts)?;
        Ok(doc)
    }

    pub fn encode(&self, password: &[u8]) -> Result<Vec<u8>, String> {
        validate(&self.hosts)?;
        crypto::encode(
            serde_json::to_vec(self).map_err(|e| e.to_string())?,
            password,
        )
    }
}

fn same_endpoint(a: &Host, b: &Host) -> bool {
    a.ssh_host.eq_ignore_ascii_case(&b.ssh_host)
        && a.ssh_port == b.ssh_port
        && a.ssh_user == b.ssh_user
}

// Replace the entire profile. Preserve machine-specific credentials, the local
// sync connection and history references even on a newly enrolled computer.
pub fn localize(incoming: &[Host], local: &[Host], server: &Host) -> Result<Vec<Host>, String> {
    let mut out = portable(incoming);
    let mut used = HashSet::new();
    for h in &mut out {
        let matched = local.iter().find(|old| old.id == h.id).or_else(|| {
            local.iter().find(|old| {
                same_endpoint(old, h)
                    && !used.contains(&old.id)
                    && !incoming.iter().any(|other| other.id == old.id)
            })
        });
        if let Some(old) = matched {
            if old.id == server.id && (!same_endpoint(h, old) || h.proxy_jump != old.proxy_jump) {
                return Err("Sync server differs / 同步服务器地址不一致，请检查配置".into());
            }
            h.id = old.id.clone();
            used.insert(h.id.clone());
            if same_endpoint(h, old) {
                h.extra_options = old.extra_options.clone();
                h.identity_file = old.identity_file.clone();
                if h.id == server.id {
                    h.ssh_host = old.ssh_host.clone();
                }
            }
            for f in &mut h.forwards {
                f.last_activity_at = old
                    .forwards
                    .iter()
                    .find(|x| x.id == f.id)
                    .and_then(|x| x.last_activity_at);
            }
        }
    }
    if !used.contains(&server.id) {
        out.push(server.clone());
    }
    for (i, h) in out.iter_mut().enumerate() {
        h.manual_order = Some(i);
    }
    validate(&portable(&out))?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Forward;
    #[test]
    fn login_and_activity_are_local() {
        let mut h = Host {
            ssh_host: "example.org".into(),
            identity_file: "local key".into(),
            extra_options: "-v".into(),
            ..Host::default()
        };
        h.forwards.push(Forward {
            bind_port: "1234".into(),
            target_host: "localhost".into(),
            target_port: "22".into(),
            ..Default::default()
        });
        let mut other = portable(&[h.clone()]);
        assert_eq!(other[0].extra_options, "");
        assert_eq!(other[0].identity_file, "");
        h.forwards[0].last_activity_at = Some(789);
        assert_eq!(signature(&[h.clone()]), signature(&other));
        other[0].id = Uuid::new_v4().to_string();
        let restored = localize(&other, &[h.clone()], &h).unwrap();
        assert_eq!(restored[0].id, h.id);
        assert_eq!(restored[0].identity_file, h.identity_file);
        assert_eq!(restored[0].forwards[0].last_activity_at, Some(789));
        other[0].extra_options = "-v".into();
        assert!(validate(&other).is_err());
    }
}
