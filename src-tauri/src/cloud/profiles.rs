//! Local profiles own their files. A cloud association only adds a remote name
//! and a sync clock. It never changes the selected local workspace.
use super::*;

const DUPLICATE: &str = "Invalid or duplicate profile name / 配置名称无效或重复";
const EXISTS: &str = "Cloud name already exists / 云端已有同名配置，请换个名称";

impl Config {
    pub(super) fn detach(&mut self) {
        self.selected = false;
        self.name.clear();
        self.protected.clear();
        self.head = 0;
        self.last_sync = 0;
        self.dirty = false;
    }
}

impl Library {
    // beta.2 and beta.3 used the remote name as the only name. Caches
    // previously unchecked remain accessible as independent local profiles.
    pub(super) fn normalize(&mut self) -> bool {
        let mut changed = false;
        self.profiles.retain_mut(|p| {
            if !p.local_name.is_empty() {
                return true;
            }
            changed = true;
            if p.head == 0 {
                return false;
            }
            p.local_name = p.name.clone();
            if !p.selected {
                p.detach();
            }
            true
        });
        if self.current().is_none() {
            self.profiles.insert(
                0,
                Config {
                    id: self.active,
                    local_name: self.unique_name("默认配置"),
                    ..Default::default()
                },
            );
            changed = true;
        }
        if self.enabled && self.selected().next().is_none() {
            self.enabled = false;
            changed = true;
        }
        changed
    }

    fn unique_name(&self, base: &str) -> String {
        let mut label = base.to_owned();
        let mut i = 2;
        while self.profiles.iter().any(|p| p.local_name == label) {
            label = format!("{base} ({i})");
            i += 1;
        }
        label
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Edit {
    Create {
        name: String,
        source: Option<String>,
    },
    Rename {
        name: String,
        new: String,
    },
    Unlink {
        name: String,
    },
    Delete {
        name: String,
    },
}

#[tauri::command]
pub fn profile_edit(edit: Edit, state: State<AppState>) -> Result<(), String> {
    edit_local(&state, edit)
}

pub(super) fn edit_local(state: &AppState, edit: Edit) -> Result<(), String> {
    let cloud = &state.cloud;
    let _guard = if matches!(edit, Edit::Delete { .. } | Edit::Unlink { .. }) {
        Some(cloud.operation.try_lock().map_err(|_| BUSY)?)
    } else {
        None
    };
    let hosts = state.hosts.lock().map_err(lock_error)?;
    let mut rt = cloud.inner.lock().map_err(lock_error)?;
    let mut lib = rt.config.clone();
    let index = |name: &str| {
        lib.profiles
            .iter()
            .position(|p| p.local_name == name)
            .ok_or(CHANGED)
    };
    let validate = |name: &str| {
        if name.trim() != name
            || name.is_empty()
            || name.chars().count() > 180
            || name.chars().any(char::is_control)
            || index(name).is_ok()
        {
            Err(DUPLICATE)
        } else {
            Ok(())
        }
    };
    let mut removed = None;
    match edit {
        Edit::Create { name, source } => {
            validate(&name)?;
            let mut data = match source {
                None => vec![],
                Some(label) => {
                    let p = &lib.profiles[index(&label)?];
                    if p.id == lib.active {
                        hosts.clone()
                    } else {
                        read_json(directory(&state.data_dir, p.id).join("hosts.json"))?
                    }
                }
            };
            for h in &mut data {
                for f in &mut h.forwards {
                    f.last_activity_at = None;
                }
            }
            let id = Some(Uuid::new_v4());
            write_json(directory(&state.data_dir, id).join("hosts.json"), &data)?;
            lib.profiles.push(Config {
                id,
                local_name: name,
                signature: signature(&data),
                ..Default::default()
            });
        }
        Edit::Rename { name, new } => {
            validate(&new)?;
            let i = index(&name)?;
            lib.profiles[i].local_name = new;
        }
        Edit::Unlink { name } => {
            let i = index(&name)?;
            lib.profiles[i].detach();
        }
        Edit::Delete { name } => {
            let i = index(&name)?;
            if lib.profiles.len() <= 1 || lib.profiles[i].id == lib.active {
                return Err("Switch profiles before deleting / 请先切换到其他配置".into());
            }
            removed = Some(lib.profiles.remove(i));
        }
    }
    if lib.selected().next().is_none() {
        lib.enabled = false;
    }
    write_json(cloud.path.clone(), &lib)?;
    rt.config = lib;
    rt.workspace_epoch = rt.workspace_epoch.wrapping_add(1);
    if !rt.config.enabled {
        rt.error.clear();
    }
    if let Some(p) = removed {
        // The original profile shares the application data directory.
        // Only remove files owned by this profile, never the app directory.
        let dir = directory(&state.data_dir, p.id);
        for file in ["hosts.json", "history.json", "transfer-folders.json"] {
            let path = dir.join(file);
            if path.is_file() {
                fs::remove_file(path).map_err(|e| e.to_string())?;
            }
        }
        let backups = dir.join("cloud-backups");
        if let Ok(files) = fs::read_dir(&backups) {
            for entry in files.flatten() {
                let name = entry.file_name();
                if name
                    .to_str()
                    .and_then(|n| {
                        n.strip_prefix("hosts-")?
                            .strip_suffix(".json")?
                            .parse::<i64>()
                            .ok()
                    })
                    .is_some()
                {
                    fs::remove_file(entry.path()).map_err(|e| e.to_string())?;
                }
            }
            let _ = fs::remove_dir(backups);
        }
        if p.id.is_some() {
            let _ = fs::remove_dir(dir);
        }
    }
    Ok(())
}

#[derive(Deserialize)]
pub struct Remote {
    pub(super) name: String,
    pub(super) passphrase: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Link {
    Upload { local: String, remote: Remote },
    Add { profiles: Vec<Remote> },
}

#[tauri::command]
pub async fn profile_link(
    link: Link,
    password: Option<String>,
    app: AppHandle,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        link_inner(&state, link, |h| {
            Sftp::connect(h, password.as_deref(), &state.data_dir, Default::default())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(super) fn link_inner(
    state: &AppState,
    link: Link,
    connect: impl FnOnce(&Host) -> Result<Sftp, String>,
) -> Result<(), String> {
    let cloud = &state.cloud;
    let _guard = cloud.operation.try_lock().map_err(|_| BUSY)?;
    let (active, mut lib, epoch) = {
        let hosts = state.hosts.lock().map_err(lock_error)?;
        let rt = cloud.inner.lock().map_err(lock_error)?;
        (hosts.clone(), rt.config.clone(), rt.workspace_epoch)
    };
    let mut s = connect(lib.server.as_ref().ok_or(MISSING)?)?;
    let mut pending = Vec::new();
    let (upload, entries) = match link {
        Link::Upload { local, remote } => {
            if !lib
                .current()
                .is_some_and(|p| !p.selected && p.local_name == local)
            {
                return Err(CHANGED.into());
            }
            (true, vec![remote])
        }
        Link::Add { profiles } if !profiles.is_empty() => (false, profiles),
        _ => return Err(MISSING.into()),
    };
    for Remote { name, passphrase } in entries {
        if !remote::valid_name(&name) {
            return Err(DUPLICATE.into());
        }
        if lib.selected().any(|p| p.name == name) {
            return Err(EXISTS.into());
        }
        let target = lib.target(&name)?;
        let folder = Folder::inspect(&mut s, &target, false)?;
        let key = passphrase.as_bytes();
        let protected = crypto::protect(key, true)?;
        let (id, local_name, data, modified, head) = if upload {
            if folder.head() != 0 {
                return Err(EXISTS.into());
            }
            let doc = Snapshot {
                schema: if active.is_empty() { 2 } else { 1 },
                hosts: portable(&active),
                device: std::env::var("COMPUTERNAME").unwrap_or_default(),
                modified: now_millis(),
            };
            let bytes = doc.encode(key)?;
            let head = Folder::publish(&mut s, &target, 0, &bytes)?;
            (
                lib.active,
                lib.current().ok_or(CHANGED)?.local_name.clone(),
                active.clone(),
                doc.modified,
                head,
            )
        } else {
            let head = folder.head();
            let doc = Snapshot::decode(&folder.read(&mut s, head)?, key)
                .map_err(|e| format!("{name} · {e}"))?;
            let mut local = profile::localize(&doc.hosts, &active)?;
            for host in &mut local {
                for forward in &mut host.forwards {
                    forward.last_activity_at = None;
                }
            }
            (
                Some(Uuid::new_v4()),
                lib.unique_name(&name),
                local,
                doc.modified,
                head,
            )
        };
        let profile = Config {
            id,
            local_name,
            name,
            selected: true,
            protected,
            head,
            modified,
            signature: signature(&data),
            dirty: false,
            last_sync: now_millis(),
        };
        if upload {
            let p = lib
                .profiles
                .iter_mut()
                .find(|p| p.id == id)
                .ok_or(CHANGED)?;
            *p = profile;
        } else {
            pending.push((id, data));
            lib.profiles.push(profile);
        }
    }
    // No host lock is held while waiting for SFTP. Preserve edits and the
    // current selection if the user switched during a slow request.
    let _hosts = state.hosts.lock().map_err(lock_error)?;
    let mut rt = cloud.inner.lock().map_err(lock_error)?;
    if upload {
        let p = rt
            .config
            .profiles
            .iter()
            .find(|p| p.id == lib.active)
            .ok_or(CHANGED)?;
        let linked = lib.current().ok_or(CHANGED)?;
        let mut new = linked.clone();
        new.local_name = p.local_name.clone();
        if p.signature != new.signature && !p.signature.is_empty() {
            new.signature = p.signature.clone();
            new.dirty = true;
            new.modified = p.modified.max(new.modified + 1);
        }
        lib = rt.config.clone();
        let linked_id = new.id;
        *lib.profiles
            .iter_mut()
            .find(|p| p.id == linked_id)
            .ok_or(CHANGED)? = new;
    } else {
        if rt.workspace_epoch != epoch {
            return Err(CHANGED.into());
        }
        lib.profiles[..rt.config.profiles.len()].clone_from_slice(&rt.config.profiles);
        for (id, data) in pending {
            write_json(directory(&state.data_dir, id).join("hosts.json"), &data)?;
        }
    }
    write_json(cloud.path.clone(), &lib)?;
    rt.config = lib;
    if rt.config.enabled {
        rt.due = Some(Instant::now());
    }
    Ok(())
}
