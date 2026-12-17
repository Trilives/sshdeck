//! One device-local binding and one shared, versioned profile. The worker
//! never holds a host/settings lock while waiting for SSH.
mod crypto;
mod profile;
mod remote;
#[cfg(test)]
mod tests;

use crate::{
    model::Host,
    ssh::sftp::Sftp,
    state::AppState,
    store::{read_json, write_json},
    util::{lock_error, now_millis},
};
use profile::{binding, portable, signature, Snapshot};
use remote::{Folder, Version};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State};

const BACKUPS: usize = 5;
const CHANGED: &str = "Configuration changed. Refresh and retry / 配置已变更，请刷新重试";
const BUSY: &str = "Sync in progress / 正在同步";
const LOCKED: &str = "Turn off sync before editing / 请先关闭云同步再修改配置";
const MISSING: &str = "Configure the sync server first / 请先配置同步服务器";

#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    host_id: String,
    root: String,
    name: String,
}

#[derive(Default, Clone, Serialize, Deserialize)]
struct Config {
    enabled: bool,
    target: Option<Target>,
    binding: String,
    protected: Vec<u8>,
    // 0 means the device has never joined this profile. A newly added
    // bootstrap host must not supersede a populated remote profile.
    head: u32,
    modified: i64,
    signature: String,
    dirty: bool,
    last_sync: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    enabled: bool,
    target: Option<Target>,
    encrypted: bool,
    busy: bool,
    error: String,
    last_sync: i64,
    head: u32,
    dirty: bool,
}

struct Runtime {
    config: Config,
    error: String,
    due: Option<Instant>,
}

pub struct Cloud {
    path: PathBuf,
    inner: Mutex<Runtime>,
    operation: Mutex<()>,
}

impl Cloud {
    pub fn load(dir: &Path) -> Self {
        let path = dir.join("cloud.json");
        let (config, error) = if path.exists() {
            match read_json(path.clone()) {
                Ok(c) => (c, String::new()),
                Err(e) => (Config::default(), e),
            }
        } else {
            (Config::default(), String::new())
        };
        Self {
            path,
            inner: Mutex::new(Runtime {
                config,
                error,
                due: Some(Instant::now()),
            }),
            operation: Mutex::new(()),
        }
    }

    fn status(&self) -> Result<Status, String> {
        let state = self.inner.lock().map_err(lock_error)?;
        let c = &state.config;
        Ok(Status {
            enabled: c.enabled,
            target: c.target.clone(),
            encrypted: !c.protected.is_empty(),
            busy: self.operation.try_lock().is_err(),
            error: state.error.clone(),
            last_sync: c.last_sync,
            head: c.head,
            dirty: c.dirty,
        })
    }

    fn save(&self, c: Config, due: Option<Instant>) -> Result<(), String> {
        let mut state = self.inner.lock().map_err(lock_error)?;
        write_json(self.path.clone(), &c)?;
        *state = Runtime {
            config: c,
            error: String::new(),
            due,
        };
        Ok(())
    }

    // Called under the host lock, after the local write has committed.
    pub fn edited(&self, hosts: &[Host]) {
        let Ok(mut state) = self.inner.lock() else {
            return;
        };
        let c = &mut state.config;
        let Some(t) = &c.target else {
            return;
        };
        if !hosts
            .iter()
            .any(|h| h.id == t.host_id && binding(h) == c.binding)
        {
            c.enabled = false;
            c.target = None;
            c.protected.clear();
            state.error = MISSING.into();
        } else {
            let next = signature(hosts);
            if c.signature == next {
                return;
            }
            c.signature = next;
            c.modified = now_millis().max(c.modified + 1);
            c.dirty = true;
            state.due = Some(Instant::now() + Duration::from_secs(5));
        }
        if let Err(error) = write_json(self.path.clone(), &state.config) {
            state.error = error;
        }
    }
}

#[tauri::command]
pub fn cloud_status(state: State<AppState>) -> Result<Status, String> {
    state.cloud.status()
}

fn server<'a>(hosts: &'a [Host], id: &str) -> Result<&'a Host, String> {
    let h = hosts.iter().find(|h| h.id == id).ok_or(MISSING)?;
    crate::validate::validate_host_connection(h)?;
    Ok(h)
}

#[tauri::command]
pub fn cloud_configure(
    target: Target,
    encrypted: bool,
    passphrase: String,
    state: State<AppState>,
) -> Result<(), String> {
    configure(&state, target, encrypted, passphrase)
}

fn configure(
    state: &AppState,
    target: Target,
    encrypted: bool,
    passphrase: String,
) -> Result<(), String> {
    let cloud = &state.cloud;
    let _guard = cloud.operation.try_lock().map_err(|_| BUSY)?;
    let hosts = state.hosts.lock().map_err(lock_error)?;
    let prev = cloud.inner.lock().map_err(lock_error)?.config.clone();
    if prev.enabled {
        return Err(LOCKED.into());
    }
    if !remote::valid_name(&target.name) || !remote::valid_root(&target.root) {
        return Err("Invalid directory or profile name / 目录或配置名称无效".into());
    }
    let host = server(&hosts, &target.host_id)?;
    let same = prev.target.as_ref() == Some(&target) && prev.binding == binding(host);
    let mut c = if same {
        prev
    } else {
        Config {
            target: Some(target),
            binding: binding(host),
            signature: signature(&hosts),
            ..Default::default()
        }
    };
    if !encrypted {
        c.protected.clear();
    } else if !passphrase.is_empty() {
        c.protected = crypto::protect(passphrase.as_bytes(), true)?;
    } else if c.protected.is_empty() {
        return Err("Sync password required / 请填写同步密码".into());
    }
    cloud.save(c, None)
}

#[tauri::command]
pub fn cloud_disable(state: State<AppState>) -> Result<(), String> {
    let cloud = &state.cloud;
    let _guard = cloud.operation.try_lock().map_err(|_| BUSY)?;
    let _hosts = state.hosts.lock().map_err(lock_error)?;
    let mut c = cloud.inner.lock().map_err(lock_error)?.config.clone();
    c.enabled = false;
    cloud.save(c, None)
}

#[tauri::command]
pub async fn cloud_names(
    host_id: String,
    root: String,
    password: Option<String>,
    app: AppHandle,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let host = state.find_host(&host_id)?;
        crate::validate::validate_host_connection(&host)?;
        let mut s = Sftp::connect(
            &host,
            password.as_deref(),
            &state.data_dir,
            Default::default(),
        )?;
        remote::names(&mut s, &root)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Auto,
    Inspect,
    Preview,
    Activate,
    Rollback,
    #[serde(skip)]
    Upload,
    #[serde(skip)]
    Pull,
    #[serde(skip)]
    Idle,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    action: Action,
    password: Option<String>,
    head: Option<u32>,
    local: Option<String>,
    version: Option<u32>,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    head: u32,
    local: String,
    versions: Vec<Version>,
    device: String,
    modified: i64,
    hosts: usize,
    forwards: usize,
    source: &'static str,
}

fn decide(c: &Config, remote: Option<&Snapshot>, head: u32) -> Result<Action, String> {
    let Some(doc) = remote else {
        if c.head > 0 {
            return Err("Remote profile missing / 远程配置已丢失，请检查服务器和目录".into());
        }
        return Ok(Action::Upload);
    };
    if head < c.head {
        return Err(CHANGED.into());
    }
    if c.dirty && c.modified > doc.modified {
        return Ok(Action::Upload);
    }
    if head > c.head || c.dirty {
        return Ok(Action::Pull);
    }
    Ok(Action::Idle)
}

fn backup(dir: &Path, hosts: &[Host]) -> Result<(), String> {
    let folder = dir.join("cloud-backups");
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let mut files: Vec<_> = fs::read_dir(&folder)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter_map(|f| {
            let name = f.file_name().into_string().ok()?;
            let stamp = name
                .strip_prefix("hosts-")?
                .strip_suffix(".json")?
                .parse::<i64>()
                .ok()?;
            Some((stamp, f.path()))
        })
        .collect();
    files.sort_unstable_by_key(|x| std::cmp::Reverse(x.0));
    let stamp = now_millis().max(files.first().map_or(0, |x| x.0.saturating_add(1)));
    write_json(folder.join(format!("hosts-{stamp}.json")), &hosts)?;
    for (_, path) in files.into_iter().skip(BACKUPS - 1) {
        fs::remove_file(path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn run(state: &AppState, req: Request) -> Result<Report, String> {
    let cloud = &state.cloud;
    let _guard = cloud.operation.try_lock().map_err(|_| BUSY)?;
    let result = sync_inner(state, &req, |host| {
        Sftp::connect(
            host,
            req.password.as_deref(),
            &state.data_dir,
            Default::default(),
        )
    });
    let mut rt = cloud.inner.lock().map_err(lock_error)?;
    if let Err(e) = &result {
        rt.error = e.clone();
    } else if req.action == Action::Preview {
        rt.error.clear();
    }
    if rt.config.enabled && rt.due.is_none() {
        rt.due = Some(Instant::now() + Duration::from_secs(120));
    }
    result
}

fn sync_inner(
    state: &AppState,
    req: &Request,
    connect: impl FnOnce(&Host) -> Result<Sftp, String>,
) -> Result<Report, String> {
    let (local, mut c) = {
        let hosts = state.hosts.lock().map_err(lock_error)?;
        let c = state.cloud.inner.lock().map_err(lock_error)?.config.clone();
        (hosts.clone(), c)
    };
    let requires_enabled = !matches!(req.action, Action::Preview | Action::Activate);
    if c.enabled != requires_enabled {
        return Err(MISSING.into());
    }
    let target = c.target.as_ref().ok_or(MISSING)?;
    let host = server(&local, &target.host_id)?;
    if binding(host) != c.binding {
        return Err(MISSING.into());
    }
    let sig = signature(&local);
    if sig != c.signature && req.action == Action::Auto {
        return Err(CHANGED.into());
    }
    let mut s = connect(host)?;
    let folder = Folder::inspect(&mut s, target, false)?;
    let head = folder.head();
    if matches!(req.action, Action::Activate | Action::Rollback)
        && (req.head != Some(head) || req.local.as_ref() != Some(&sig))
    {
        return Err(CHANGED.into());
    }
    if req.action == Action::Auto && head != 0 && head == c.head && !c.dirty {
        let mut rt = state.cloud.inner.lock().map_err(lock_error)?;
        if rt.config.enabled && rt.config.signature == sig {
            rt.error.clear();
            rt.config.last_sync = now_millis();
        }
        return Ok(Report::default());
    }
    let password = crypto::protect(&c.protected, false)?;
    let read = |s: &mut Sftp, n| Snapshot::decode(&folder.read(s, n)?, &password);
    let current = if head > 0 {
        Some(read(&mut s, head)?)
    } else {
        None
    };
    let mut action = match req.action {
        Action::Auto | Action::Preview | Action::Activate => decide(&c, current.as_ref(), head)?,
        a => a,
    };
    if action == Action::Upload
        && current.as_ref().is_some_and(|doc| {
            profile::localize(&doc.hosts, &local, host).is_ok_and(|v| signature(&v) == sig)
        })
    {
        action = Action::Idle;
    }
    if matches!(req.action, Action::Preview | Action::Inspect) {
        let mut r = Report {
            head,
            local: sig,
            versions: folder.versions,
            ..Default::default()
        };
        if action == Action::Upload {
            profile::validate(&portable(&local))?;
            r.source = "local";
            r.modified = c.modified;
            r.device = std::env::var("COMPUTERNAME").unwrap_or_default();
            r.hosts = local.len();
            r.forwards = local.iter().map(|h| h.forwards.len()).sum();
        } else if let Some(doc) = current {
            if action == Action::Pull {
                profile::localize(&doc.hosts, &local, host)?;
            }
            r.source = if action == Action::Idle {
                "current"
            } else {
                "remote"
            };
            r.device = doc.device;
            r.modified = doc.modified;
            r.hosts = doc.hosts.len();
            r.forwards = doc.hosts.iter().map(|h| h.forwards.len()).sum();
        }
        return Ok(r);
    }
    c.enabled = true;
    let mut next = None;
    let remote_time = current.as_ref().map_or(0, |doc| doc.modified);
    c.head = head;
    match action {
        Action::Upload | Action::Rollback => {
            let hosts = if action == Action::Rollback {
                let n = req.version.filter(|v| *v < head).ok_or(CHANGED)?;
                let old = read(&mut s, n)?;
                next = Some(profile::localize(&old.hosts, &local, host)?);
                old.hosts
            } else {
                portable(&local)
            };
            c.modified = if action == Action::Upload && c.modified > 0 {
                c.modified
            } else {
                now_millis().max(remote_time + 1).max(c.modified)
            };
            let doc = Snapshot {
                schema: 1,
                device: std::env::var("COMPUTERNAME").unwrap_or_default(),
                modified: c.modified,
                hosts,
            };
            let bytes = doc.encode(&password)?;
            {
                let live = state.hosts.lock().map_err(lock_error)?;
                if signature(&live) != sig || binding(server(&live, &target.host_id)?) != c.binding
                {
                    return Err(CHANGED.into());
                }
            }
            if next.is_some() && !state.tunnels.lock().map_err(lock_error)?.is_empty() {
                return Err("Disconnect forwards / 请先断开转发".into());
            }
            c.head = Folder::publish(&mut s, target, head, &bytes)?;
        }
        Action::Pull => {
            let doc = current.ok_or(CHANGED)?;
            c.modified = doc.modified;
            next = Some(profile::localize(&doc.hosts, &local, host)?);
        }
        Action::Idle => c.modified = remote_time,
        _ => unreachable!(),
    }
    finish(state, c, &sig, next)
}

fn finish(
    state: &AppState,
    mut c: Config,
    sig: &str,
    next: Option<Vec<Host>>,
) -> Result<Report, String> {
    let mut hosts = state.hosts.lock().map_err(lock_error)?;
    if signature(&hosts) != sig
        || binding(server(&hosts, &c.target.as_ref().ok_or(MISSING)?.host_id)?) != c.binding
    {
        return Err(CHANGED.into());
    }
    if let Some(next) = next.filter(|n| signature(n) != sig) {
        // A device-local key path can change during the SFTP request without
        // advancing the shared clock. Always keep the latest local credentials.
        let server = server(&hosts, &c.target.as_ref().ok_or(MISSING)?.host_id)?;
        let next = profile::localize(&next, &hosts, server)?;
        let tunnels = state.tunnels.try_lock().map_err(|_| BUSY)?;
        if !tunnels.is_empty() {
            return Err("Waiting for forwards to stop / 转发运行中，稍后重试".into());
        }
        backup(&state.data_dir, &hosts)?;
        write_json(state.hosts_path(), &next)?;
        *hosts = next;
    }
    c.signature = signature(&hosts);
    c.dirty = false;
    c.last_sync = now_millis();
    state.cloud.save(c, None)?;
    Ok(Report::default())
}

#[tauri::command]
pub async fn cloud_sync(request: Request, app: AppHandle) -> Result<Report, String> {
    tauri::async_runtime::spawn_blocking(move || run(&app.state::<AppState>(), request))
        .await
        .map_err(|e| e.to_string())?
}

pub fn start(app: AppHandle) {
    std::thread::spawn(move || loop {
        let state = app.state::<AppState>();
        let due = {
            let Ok(mut rt) = state.cloud.inner.lock() else {
                return;
            };
            if rt.config.enabled && rt.due.is_some_and(|t| Instant::now() >= t) {
                rt.due = Some(Instant::now() + Duration::from_secs(120));
                true
            } else {
                false
            }
        };
        if due {
            let _ = run(
                &state,
                Request {
                    action: Action::Auto,
                    password: None,
                    head: None,
                    local: None,
                    version: None,
                },
            );
        }
        std::thread::sleep(Duration::from_secs(1));
    });
}
