//! One local sync connection, multiple independently versioned SFTP profiles.
//! Only the current profile is loaded into the live SSHDeck workspace.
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
use uuid::Uuid;

const BACKUPS: usize = 5;
const CHANGED: &str = "Configuration changed. Refresh and retry / 配置已变更，请刷新重试";
const BUSY: &str = "Sync in progress / 正在同步";
const LOCKED: &str = "Turn off sync before editing / 请先关闭云同步再修改配置";
const MISSING: &str = "Configure the sync server first / 请先配置同步服务器";
const RUNNING: &str = "Disconnect forwards before switching / 请先断开转发再切换配置";

#[derive(Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    host_id: String,
    root: String,
    name: String,
}

// The original profile uses the original files. All other directories are
// generated locally and never use untrusted remote names as Windows paths.
fn directory(base: &Path, id: Option<Uuid>) -> PathBuf {
    id.map_or_else(
        || base.to_owned(),
        |id| base.join("cloud-profiles").join(id.to_string()),
    )
}

#[derive(Default, Clone, Serialize, Deserialize)]
struct Config {
    #[serde(default)]
    id: Option<Uuid>,
    #[serde(default)]
    name: String,
    #[serde(default)]
    selected: bool,
    #[serde(default)]
    seed: Option<Seed>,
    protected: Vec<u8>,
    head: u32,
    modified: i64,
    signature: String,
    dirty: bool,
    last_sync: i64,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Seed {
    Current,
    Blank,
    Copy { name: String },
    Existing,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    name: String,
    seed: Seed,
    encrypted: bool,
    passphrase: String,
}
#[derive(Default, Clone, Serialize, Deserialize)]
struct Library {
    enabled: bool,
    root: String,
    server: Option<Host>,
    active: Option<Uuid>,
    profiles: Vec<Config>,
}
#[derive(Deserialize)]
struct Legacy {
    enabled: bool,
    target: Option<Target>,
    binding: String,
    #[serde(flatten)]
    clock: Config,
}
impl Library {
    fn load(dir: &Path, path: PathBuf) -> Result<Self, String> {
        if !path.exists() {
            return Ok(Self::default());
        }
        let data: serde_json::Value = read_json(path)?;
        if data.get("profiles").is_some() {
            return serde_json::from_value(data).map_err(|e| e.to_string());
        }
        let old: Legacy = serde_json::from_value(data).map_err(|e| e.to_string())?;
        let Some(t) = old.target else {
            return Ok(Self::default());
        };
        let hosts: Vec<Host> = read_json(dir.join("hosts.json"))?;
        let mut server = hosts
            .into_iter()
            .find(|h| h.id == t.host_id && binding(h) == old.binding)
            .ok_or(MISSING)?;
        server.forwards.clear();
        Ok(Self {
            enabled: old.enabled,
            root: t.root,
            server: Some(server),
            active: None,
            profiles: vec![Config {
                name: t.name,
                selected: true,
                ..old.clock
            }],
        })
    }
    fn current(&self) -> Option<&Config> {
        self.profiles.iter().find(|p| p.id == self.active)
    }
    fn target(&self, name: &str) -> Result<Target, String> {
        Ok(Target {
            host_id: self.server.as_ref().ok_or(MISSING)?.id.clone(),
            root: self.root.clone(),
            name: name.to_owned(),
        })
    }
    fn selected(&self) -> impl Iterator<Item = &Config> {
        self.profiles.iter().filter(|p| p.selected)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProfileInfo {
    name: String,
    selected: bool,
    cached: bool,
    encrypted: bool,
    head: u32,
    seed: Option<Seed>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    enabled: bool,
    target: Option<Target>,
    server: Option<Host>,
    profiles: Vec<ProfileInfo>,
    active: Option<String>,
    busy: bool,
    error: String,
    last_sync: i64,
    head: u32,
    dirty: bool,
}
struct Runtime {
    config: Library,
    workspace_epoch: u64,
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
        let (config, error) = match Library::load(dir, path.clone()) {
            Ok(c) => (c, String::new()),
            Err(e) => (Library::default(), e),
        };
        Self {
            path,
            inner: Mutex::new(Runtime {
                config,
                workspace_epoch: 0,
                error,
                due: Some(Instant::now()),
            }),
            operation: Mutex::new(()),
        }
    }
    pub fn active_dir(&self) -> PathBuf {
        let rt = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        directory(self.path.parent().unwrap(), rt.config.active)
    }
    fn status(&self) -> Result<Status, String> {
        let state = self.inner.lock().map_err(lock_error)?;
        let lib = &state.config;
        let active = lib.current();
        let chosen = active
            .filter(|p| p.selected)
            .or_else(|| lib.selected().next());
        let mut server = lib.server.clone();
        if let Some(h) = &mut server {
            h.extra_options.clear();
            h.identity_file.clear();
        }
        Ok(Status {
            enabled: lib.enabled,
            target: chosen.and_then(|p| lib.target(&p.name).ok()),
            server,
            profiles: lib
                .profiles
                .iter()
                .map(|p| ProfileInfo {
                    name: p.name.clone(),
                    selected: p.selected,
                    cached: p.head > 0,
                    encrypted: !p.protected.is_empty(),
                    head: p.head,
                    seed: p.seed.clone(),
                })
                .collect(),
            active: active.filter(|p| p.head > 0).map(|p| p.name.clone()),
            busy: self.operation.try_lock().is_err(),
            error: state.error.clone(),
            last_sync: chosen.map_or(0, |p| p.last_sync),
            head: chosen.map_or(0, |p| p.head),
            dirty: lib.profiles.iter().any(|p| p.selected && p.dirty),
        })
    }
    fn save(&self, c: Library, due: Option<Instant>) -> Result<(), String> {
        let mut rt = self.inner.lock().map_err(lock_error)?;
        write_json(self.path.clone(), &c)?;
        *rt = Runtime {
            config: c,
            workspace_epoch: rt.workspace_epoch,
            error: String::new(),
            due,
        };
        Ok(())
    }
    pub fn edited(&self, hosts: &[Host]) {
        let Ok(mut rt) = self.inner.lock() else {
            return;
        };
        let lib = &mut rt.config;
        let Some(p) = lib.profiles.iter_mut().find(|p| p.id == lib.active) else {
            return;
        };
        let sig = signature(hosts);
        if p.signature == sig {
            return;
        }
        p.signature = sig;
        p.modified = now_millis().max(p.modified + 1);
        // Never overwrite an existing cloud profile before first enrollment.
        p.dirty = p.head > 0;
        rt.due = Some(Instant::now() + Duration::from_secs(5));
        if let Err(e) = write_json(self.path.clone(), &rt.config) {
            rt.error = e;
        }
    }
}

#[tauri::command]
pub fn cloud_status(state: State<AppState>) -> Result<Status, String> {
    state.cloud.status()
}

fn connection(state: &AppState, id: &str) -> Result<Host, String> {
    let mut host = state.find_host(id).or_else(|_| {
        state
            .cloud
            .inner
            .lock()
            .map_err(lock_error)?
            .config
            .server
            .clone()
            .filter(|h| h.id == id)
            .ok_or_else(|| MISSING.to_string())
    })?;
    crate::validate::validate_host_connection(&host)?;
    host.forwards.clear();
    Ok(host)
}
#[tauri::command]
pub fn cloud_configure(
    target: Target,
    choices: Vec<Choice>,
    state: State<AppState>,
) -> Result<(), String> {
    configure(&state, target, choices)
}
fn configure(state: &AppState, target: Target, choices: Vec<Choice>) -> Result<(), String> {
    let cloud = &state.cloud;
    let _guard = cloud.operation.try_lock().map_err(|_| BUSY)?;
    let server = connection(state, &target.host_id)?;
    let hosts = state.hosts.lock().map_err(lock_error)?;
    let mut lib = cloud.inner.lock().map_err(lock_error)?.config.clone();
    if lib.enabled {
        return Err(LOCKED.into());
    }
    if !remote::valid_root(&target.root) || choices.is_empty() {
        return Err(MISSING.into());
    }
    let same = lib.root == target.root
        && lib
            .server
            .as_ref()
            .is_some_and(|h| binding(h) == binding(&server));
    // A different server/root gets a new cache namespace, never the old clock.
    if !same {
        lib.profiles.clear();
    }
    lib.root = target.root;
    lib.server = Some(server);
    for p in &mut lib.profiles {
        p.selected = false;
    }
    for choice in choices {
        if !remote::valid_name(&choice.name) || lib.selected().any(|p| p.name == choice.name) {
            return Err("Invalid or duplicate name / 名称无效或重复".into());
        }
        let pos = lib.profiles.iter().position(|p| p.name == choice.name);
        let p = if let Some(i) = pos {
            &mut lib.profiles[i]
        } else {
            let first = lib.profiles.is_empty() && lib.active.is_none();
            lib.profiles.push(Config {
                id: if first { None } else { Some(Uuid::new_v4()) },
                name: choice.name,
                signature: if first {
                    signature(&hosts)
                } else {
                    String::new()
                },
                ..Default::default()
            });
            lib.profiles.last_mut().unwrap()
        };
        p.selected = true;
        if p.head == 0 {
            p.seed = Some(choice.seed);
        }
        if !choice.encrypted {
            p.protected.clear();
        } else if !choice.passphrase.is_empty() {
            p.protected = crypto::protect(choice.passphrase.as_bytes(), true)?;
        } else if p.protected.is_empty() {
            return Err(format!(
                "Sync password required / 请填写同步密码 · {}",
                p.name
            ));
        }
    }
    lib.profiles.retain(|p| p.selected || p.head > 0);
    cloud.save(lib, None)
}
#[tauri::command]
pub fn cloud_disable(state: State<AppState>) -> Result<(), String> {
    let cloud = &state.cloud;
    let _guard = cloud.operation.try_lock().map_err(|_| BUSY)?;
    let _hosts = state.hosts.lock().map_err(lock_error)?;
    let mut lib = cloud.inner.lock().map_err(lock_error)?.config.clone();
    lib.enabled = false;
    cloud.save(lib, None)
}
#[tauri::command]
pub async fn cloud_names(
    host_id: String,
    root: String,
    password: Option<String>,
    app: AppHandle,
) -> Result<Vec<remote::Listing>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let host = connection(&state, &host_id)?;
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

#[derive(Serialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    name: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    batch: Vec<Report>,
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

#[tauri::command]
pub fn cloud_switch(
    name: String,
    disconnect: bool,
    state: State<AppState>,
    app: AppHandle,
) -> Result<(), String> {
    if app.state::<crate::files::FileTransfers>().active_count() > 0 {
        return Err("Wait for transfers to finish / 请等待文件传输完成".into());
    }
    if disconnect {
        crate::commands::forwards::disconnect_all(state.clone(), app.clone())?;
    }
    switch_local(&state, &name)
}

// Only disk and memory are touched. A slow/offline SSH request never owns
// these locks; its commit checks which workspace is live before applying.
fn switch_local(state: &AppState, name: &str) -> Result<(), String> {
    let mut hosts = state.hosts.lock().map_err(lock_error)?;
    let mut lib = state.cloud.inner.lock().map_err(lock_error)?.config.clone();
    let p = lib
        .selected()
        .find(|p| p.name == name && p.head > 0)
        .ok_or(MISSING)?;
    if lib.active == p.id {
        return Ok(());
    }
    lib.active = p.id;
    let dir = directory(&state.data_dir, lib.active);
    let next: Vec<Host> = read_json(dir.join("hosts.json"))?;
    install(state, &mut hosts, lib, next)
}

fn install(
    state: &AppState,
    hosts: &mut Vec<Host>,
    lib: Library,
    mut next: Vec<Host>,
) -> Result<(), String> {
    let tunnels = state.tunnels.try_lock().map_err(|_| BUSY)?;
    if !tunnels.is_empty() {
        return Err(RUNNING.into());
    }
    let dir = directory(&state.data_dir, lib.active);
    let mut history = state.history.lock().map_err(lock_error)?;
    let mut folders = state.transfer_folders.lock().map_err(lock_error)?;
    let new_history: Vec<crate::model::HistoryEntry> =
        read_json(dir.join("history.json")).unwrap_or_default();
    let new_folders = read_json(dir.join("transfer-folders.json")).unwrap_or_default();
    crate::host_order::initialize(&mut next);
    crate::state::restore_forward_activity(&mut next, &new_history);
    let mut rt = state.cloud.inner.lock().map_err(lock_error)?;
    write_json(state.cloud.path.clone(), &lib)?;
    rt.config = lib;
    rt.workspace_epoch = rt.workspace_epoch.wrapping_add(1);
    if rt.config.enabled {
        rt.due = Some(Instant::now());
    }
    *hosts = next;
    *history = new_history;
    *folders = new_folders;
    Ok(())
}

struct Plan {
    index: usize,
    action: Action,
    report: Report,
    hosts: Vec<Host>,
    modified: i64,
}

fn prepare(
    s: &mut Sftp,
    lib: &Library,
    index: usize,
    state: &AppState,
    active: &[Host],
    req: &Request,
) -> Result<Plan, String> {
    let p = &lib.profiles[index];
    let target = lib.target(&p.name)?;
    let folder = Folder::inspect(s, &target, false)?;
    let head = folder.head();
    let mut report = Report {
        name: p.name.clone(),
        head,
        local: p.signature.clone(),
        versions: folder.versions.clone(),
        ..Default::default()
    };
    if req.action == Action::Auto && head > 0 && head == p.head && !p.dirty {
        return Ok(Plan {
            index,
            action: Action::Idle,
            hosts: vec![],
            modified: p.modified,
            report,
        });
    }
    if req.action == Action::Rollback
        && (req.head != Some(head) || req.local.as_ref() != Some(&p.signature))
    {
        return Err(CHANGED.into());
    }
    let key = crypto::protect(&p.protected, false)?;
    let mut local: Vec<Host> = if p.id == lib.active {
        active.to_vec()
    } else if p.head > 0 {
        read_json(directory(&state.data_dir, p.id).join("hosts.json"))?
    } else {
        active.to_vec()
    };
    if p.head > 0 && signature(&local) != p.signature {
        return Err(CHANGED.into());
    }
    let mut current = if head > 0 {
        Some(Snapshot::decode(&folder.read(s, head)?, &key)?)
    } else {
        None
    };
    if p.head == 0 {
        match (&p.seed, head) {
            (Some(Seed::Existing), 0) => {
                return Err("Remote profile missing / 远程配置不存在".into())
            }
            (Some(Seed::Blank), 0) => local.clear(),
            (Some(Seed::Copy { name }), 0) => {
                if !remote::valid_name(name) || name == &p.name {
                    return Err(MISSING.into());
                }
                let source = Folder::inspect(s, &lib.target(name)?, false)?;
                let bytes = source.read(s, source.head())?;
                let source_key = if crypto::encrypted(&bytes) {
                    if let Some(src) = lib
                        .profiles
                        .iter()
                        .find(|other| other.name == *name && !other.protected.is_empty())
                    {
                        crypto::protect(&src.protected, false)?
                    } else {
                        key.clone()
                    }
                } else {
                    vec![]
                };
                let original = Snapshot::decode(&bytes, &source_key)?;
                local = profile::localize(&original.hosts, active)?;
            }
            (Some(Seed::Current | Seed::Blank | Seed::Copy { .. }), _) if head > 0 => {
                return Err("Name already exists / 同名配置已存在，请刷新".into())
            }
            _ => (),
        }
    }
    let mut action = match req.action {
        Action::Auto | Action::Preview | Action::Activate => decide(p, current.as_ref(), head)?,
        a => a,
    };
    if action == Action::Upload
        && current.as_ref().is_some_and(|doc| {
            profile::localize(&doc.hosts, &local).is_ok_and(|v| signature(&v) == signature(&local))
        })
    {
        action = Action::Idle;
    }
    let remote_time = current.as_ref().map_or(0, |doc| doc.modified);
    let mut modified = remote_time;
    if action == Action::Rollback {
        let version = req.version.filter(|n| *n < head).ok_or(CHANGED)?;
        current = Some(Snapshot::decode(&folder.read(s, version)?, &key)?);
    }
    if action == Action::Upload {
        profile::validate(&portable(&local))?;
        report.source = "local";
        report.device = std::env::var("COMPUTERNAME").unwrap_or_default();
        modified = p.modified;
    } else if let Some(doc) = current {
        report.source = if action == Action::Idle {
            "current"
        } else {
            "remote"
        };
        report.device = doc.device;
        if action != Action::Idle {
            local = profile::localize(&doc.hosts, &local)?;
        }
    }
    report.modified = modified;
    report.hosts = local.len();
    report.forwards = local.iter().map(|h| h.forwards.len()).sum();
    Ok(Plan {
        index,
        action,
        report,
        hosts: local,
        modified,
    })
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
    match &result {
        Err(e) => rt.error = e.clone(),
        Ok(_) if req.action != Action::Inspect => rt.error.clear(),
        _ => (),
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
    let (active, mut lib, epoch) = {
        let hosts = state.hosts.lock().map_err(lock_error)?;
        let rt = state.cloud.inner.lock().map_err(lock_error)?;
        (hosts.clone(), rt.config.clone(), rt.workspace_epoch)
    };
    let enrolling = matches!(req.action, Action::Preview | Action::Activate);
    if lib.enabled == enrolling || lib.selected().next().is_none() {
        return Err(MISSING.into());
    }
    let server = lib.server.as_ref().ok_or(MISSING)?;
    let mut s = connect(server)?;
    let active_sig = signature(&active);
    let single = matches!(req.action, Action::Inspect | Action::Rollback);
    let mut plans = Vec::new();
    let mut errors = vec![];
    for (index, p) in lib.profiles.iter().enumerate() {
        if !p.selected || (single && p.id != lib.active) {
            continue;
        }
        match prepare(&mut s, &lib, index, state, &active, req) {
            Ok(plan) => plans.push(plan),
            Err(err) if req.action == Action::Auto => errors.push(format!("{} · {err}", p.name)),
            Err(err) => {
                return Err(if err == CHANGED {
                    err
                } else {
                    format!("{} · {err}", p.name)
                })
            }
        }
    }
    if single && plans.is_empty() {
        return Err(MISSING.into());
    }
    if req.action == Action::Inspect {
        return Ok(plans.remove(0).report);
    }
    if enrolling {
        // Include every selected profile in the confirmation, including copies.
        let versions: Vec<_> = plans
            .iter()
            .map(|v| {
                (
                    &v.report.name,
                    v.report.head,
                    signature(&v.hosts),
                    v.report.source,
                )
            })
            .collect();
        let token = crypto::hash(
            &serde_json::to_vec(&(&lib.root, binding(server), &active_sig, versions)).unwrap(),
        );
        if req.action == Action::Preview {
            let mut report = plans[0].report.clone();
            report.local = token;
            report.batch = plans.into_iter().map(|p| p.report).collect();
            return Ok(report);
        }
        if req.local.as_ref() != Some(&token) || req.head != Some(plans[0].report.head) {
            return Err(CHANGED.into());
        }
    }
    let preferred = lib
        .current()
        .filter(|p| p.selected)
        .or_else(|| lib.selected().next())
        .ok_or(MISSING)?
        .id;
    let previous = lib.active;
    let replacing = preferred != previous
        || plans.iter().any(|v| {
            lib.profiles[v.index].id == previous
                && v.action != Action::Idle
                && signature(&v.hosts) != active_sig
        });
    if replacing && !state.tunnels.try_lock().map_err(|_| BUSY)?.is_empty() {
        if req.action != Action::Auto {
            return Err(RUNNING.into());
        }
        plans.retain(|v| lib.profiles[v.index].id != previous);
        errors.push(RUNNING.into());
    }
    if plans.is_empty() {
        return Err(errors.join("\n"));
    }
    // Check for edits or an offline switch before publishing any snapshots.
    let unchanged = |hosts: &[Host]| -> Result<(), String> {
        if signature(hosts) != active_sig
            || state
                .cloud
                .inner
                .lock()
                .map_err(lock_error)?
                .workspace_epoch
                != epoch
        {
            return Err(CHANGED.into());
        }
        Ok(())
    };
    unchanged(&state.hosts.lock().map_err(lock_error)?)?;
    for plan in &mut plans {
        if !matches!(plan.action, Action::Upload | Action::Rollback) {
            continue;
        }
        let p = &lib.profiles[plan.index];
        let target = lib.target(&p.name)?;
        let stamp = if plan.action == Action::Upload && p.modified > 0 {
            p.modified
        } else {
            now_millis().max(plan.modified + 1).max(p.modified + 1)
        };
        let doc = Snapshot {
            schema: if plan.hosts.is_empty() { 2 } else { 1 },
            modified: stamp,
            device: std::env::var("COMPUTERNAME").unwrap_or_default(),
            hosts: portable(&plan.hosts),
        };
        let bytes = doc.encode(&crypto::protect(&p.protected, false)?)?;
        match Folder::publish(&mut s, &target, plan.report.head, &bytes) {
            Ok(head) => {
                plan.report.head = head;
                plan.modified = stamp;
            }
            Err(e) if req.action == Action::Auto => {
                errors.push(format!("{} · {e}", p.name));
                plan.report.head = 0;
            }
            Err(e) => return Err(e),
        }
    }
    let mut hosts = state.hosts.lock().map_err(lock_error)?;
    unchanged(&hosts)?;
    if replacing && !state.tunnels.try_lock().map_err(|_| BUSY)?.is_empty() {
        return Err(RUNNING.into());
    }
    let mut next = None;
    for plan in plans {
        if plan.report.head == 0 {
            continue;
        }
        let p = &mut lib.profiles[plan.index];
        if plan.action != Action::Idle {
            let dir = directory(&state.data_dir, p.id);
            let sig = signature(&plan.hosts);
            let changed = if p.id == previous {
                sig != active_sig
            } else {
                p.head == 0 || sig != p.signature
            };
            if changed {
                if p.id == previous {
                    backup(&dir, &hosts)?;
                } else if p.head > 0 {
                    backup(&dir, &read_json::<Vec<Host>>(dir.join("hosts.json"))?)?;
                }
                write_json(dir.join("hosts.json"), &plan.hosts)?;
                if p.id == previous {
                    next = Some(plan.hosts);
                }
            }
            p.signature = sig;
        }
        p.head = plan.report.head;
        p.modified = plan.modified;
        p.dirty = false;
        p.seed = None;
        p.last_sync = now_millis();
    }
    lib.enabled = true;
    lib.active = preferred;
    if previous != preferred {
        let new_hosts = read_json(directory(&state.data_dir, preferred).join("hosts.json"))?;
        install(state, &mut hosts, lib, new_hosts)?;
    } else {
        if let Some(next) = next {
            *hosts = next;
        }
        state.cloud.save(lib, None)?;
    }
    if errors.is_empty() {
        Ok(Report::default())
    } else {
        Err(errors.join("\n"))
    }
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
