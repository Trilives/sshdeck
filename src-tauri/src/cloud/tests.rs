use super::*;
use std::process::Command;
use uuid::Uuid;

struct Temp(PathBuf);
impl Temp {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("sshdeck-cloud-test-{}", Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        Self(root)
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

use profiles::{edit_local, link_inner, Edit, Link, Remote};
fn remote(name: &str) -> Remote {
    Remote {
        name: name.into(),
        passphrase: String::new(),
    }
}
fn upload(name: &str) -> Link {
    Link::Upload {
        local: "默认配置".into(),
        remote: remote(name),
    }
}
fn add(name: &str) -> Link {
    Link::Add {
        profiles: vec![remote(name)],
    }
}
fn device(dir: &Path, name: &str) -> AppState {
    let mut host = Host {
        ssh_host: "server.test".into(),
        name: name.into(),
        manual_order: Some(0),
        ..Default::default()
    };
    host.identity_file = name.to_owned();
    let id = host.id.clone();
    write_json(dir.join("hosts.json"), &vec![host]).unwrap();
    let state = AppState::in_directory(dir.to_owned());
    assert!(sync_inner(&state, &request(Action::Preview), |_| panic!(
        "unconfigured"
    ))
    .is_err());
    let target = Target {
        host_id: id,
        root: "~/.sshdeck".into(),
        name: "测试 空间".into(),
    };
    configure(&state, target, false).unwrap();
    state
}

#[test]
fn upgrades_single_profile_without_replacing_local_hosts_or_advancing_clock() {
    let dir = Temp::new();
    let old = device(&dir.0, "office");
    let hosts = old.hosts.lock().unwrap().clone();
    let target = old
        .cloud
        .inner
        .lock()
        .unwrap()
        .config
        .target("测试 空间")
        .unwrap();
    write_json(
        dir.0.join("cloud.json"),
        &serde_json::json!({
            "enabled": true, "target": target, "binding": binding(&hosts[0]),
            "protected": [], "head": 7, "modified": 1234, "signature": signature(&hosts),
            "dirty": false, "last_sync": 2345
        }),
    )
    .unwrap();
    let state = AppState::in_directory(dir.0.clone());
    let status = state.cloud.status().unwrap();
    assert!(status.enabled && !status.dirty && status.head == 7);
    assert_eq!(status.active.as_deref(), Some("测试 空间"));
    assert_eq!(status.last_sync, 2345);
    assert_eq!(state.hosts_path(), dir.0.join("hosts.json"));
    assert_eq!(state.hosts.lock().unwrap()[0].identity_file, "office");
    let lib = state.cloud.inner.lock().unwrap().config.clone();
    assert_eq!(lib.profiles[0].modified, 1234);
    state.cloud.save(lib, None).unwrap();
    assert_eq!(
        AppState::in_directory(dir.0.clone())
            .cloud
            .status()
            .unwrap()
            .head,
        7
    );
}

#[test]
fn edits_not_startup_advance_clock_and_blank_workspace_retains_connection() {
    let dir = Temp::new();
    let state = device(&dir.0, "alpha");
    let mut hosts = state.hosts.lock().unwrap();
    hosts[0].name = "beta".into();
    state.persist_hosts(&hosts).unwrap();
    let time = state.cloud.inner.lock().unwrap().config.profiles[0].modified;
    assert!(time > 0);
    drop(hosts);
    let reopened = AppState::in_directory(dir.0.clone());
    assert_eq!(
        reopened.cloud.inner.lock().unwrap().config.profiles[0].modified,
        time
    );
    assert!(!reopened.cloud.status().unwrap().enabled);
    let mut hosts = reopened.hosts.lock().unwrap();
    hosts.clear();
    reopened.persist_hosts(&hosts).unwrap();
    let status = reopened.cloud.status().unwrap();
    assert!(!status.enabled && status.server.is_some());
}

#[test]
fn offline_activation_stays_disabled_and_cannot_force_a_direction() {
    let dir = Temp::new();
    let state = device(&dir.0, "alpha");
    assert!(link_inner(&state, upload("Office"), |_| Err("offline".into())).is_err());
    assert!(state.cloud.status().unwrap().profiles[0].remote.is_none());
    {
        let mut rt = state.cloud.inner.lock().unwrap();
        rt.config.profiles[0].selected = true;
        rt.config.profiles[0].head = 1;
    }
    for action in [Action::Preview, Action::Activate] {
        let attempt = sync_inner(&state, &request(action), |_| Err("offline".into()));
        assert!(matches!(attempt,Err(e) if e=="offline"));
        assert!(!state.cloud.status().unwrap().enabled);
    }
    for direction in ["upload", "pull"] {
        assert!(
            serde_json::from_value::<Request>(serde_json::json!({"action":direction})).is_err()
        );
    }
}

#[test]
fn newest_edit_wins_and_remote_breaks_ties() {
    let mut c = Config {
        head: 4,
        dirty: true,
        modified: 100,
        ..Default::default()
    };
    let doc = Snapshot {
        schema: 1,
        device: String::new(),
        hosts: vec![],
        modified: 100,
    };
    assert_eq!(decide(&c, Some(&doc), 5).unwrap(), Action::Pull);
    c.modified = 101;
    assert_eq!(decide(&c, Some(&doc), 5).unwrap(), Action::Upload);
    c.modified = 99;
    assert_eq!(decide(&c, Some(&doc), 5).unwrap(), Action::Pull);
    assert!(decide(&c, None, 0).is_err());
}

fn request(action: Action) -> Request {
    Request {
        action,
        password: None,
        head: None,
        local: None,
        version: None,
    }
}

#[test]
fn two_devices_share_one_head_with_rollback_and_five_backups() -> Result<(), String> {
    let binary = std::env::var_os("SSHDECK_SFTP_SERVER")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Program Files\Git\usr\lib\ssh\sftp-server.exe"));
    if !binary.is_file() {
        eprintln!("Set SSHDECK_SFTP_SERVER to run SFTP integration test");
        return Ok(());
    }
    let root = Temp::new();
    let a = device(&root.0.join("a"), "alpha");
    let b = device(&root.0.join("b"), "beta");

    let connect = |_: &Host| {
        let mut cmd = Command::new(&binary);
        cmd.current_dir(&root.0);
        if let Some(p) = binary.ancestors().nth(3) {
            let mut paths = vec![p.join("bin")];
            paths.extend(std::env::split_paths(
                &std::env::var_os("PATH").unwrap_or_default(),
            ));
            cmd.env("PATH", std::env::join_paths(paths).unwrap());
        }
        crate::util::no_window(&mut cmd);
        Sftp::from_command(&mut cmd, Default::default())
    };
    let sync = |d: &AppState| sync_inner(d, &request(Action::Auto), connect);
    let inspect = |d: &AppState| sync_inner(d, &request(Action::Inspect), connect);
    let activate = |d: &AppState, preview: Report| {
        sync_inner(
            d,
            &Request {
                head: Some(preview.head),
                local: Some(preview.local),
                ..request(Action::Activate)
            },
            connect,
        )
    };
    link_inner(&a, upload("测试 空间"), connect)?;
    assert!(link_inner(&b, upload("测试 空间"), connect).is_err());
    assert!(b.cloud.status()?.profiles[0].remote.is_none());
    let first = sync_inner(&a, &request(Action::Preview), connect)?;
    assert_eq!(first.source, "current");
    assert!(!a.cloud.status()?.enabled);
    activate(&a, first.clone())?;
    link_inner(&b, add("测试 空间"), connect)?;
    assert_eq!(b.hosts.lock().unwrap()[0].name, "beta");
    assert!(matches!(activate(&b,first),Err(e) if e==CHANGED));
    let second = sync_inner(&b, &request(Action::Preview), connect)?;
    assert_eq!(second.head, 1);
    assert!(!b.cloud.status()?.enabled);
    activate(&b, second)?;
    assert_eq!(b.cloud.status()?.active.as_deref(), Some("默认配置"));
    switch_local(&b, "测试 空间")?;
    let status = b.cloud.status()?;
    assert!(status.enabled);
    assert_eq!(
        configure(&b, status.target.unwrap(), false).unwrap_err(),
        LOCKED
    );
    assert_eq!(b.hosts.lock().unwrap()[0].name, "alpha");
    assert_eq!(b.hosts.lock().unwrap()[0].identity_file, "beta");
    let stale = inspect(&b)?;
    assert_eq!(stale.head, 1);
    for i in 2..=8 {
        {
            let mut hosts = a.hosts.lock().unwrap();
            hosts[0].name = format!("edit-{i}");
            a.persist_hosts(&hosts)?;
        }
        sync(&a)?;
        sync(&b)?;
        assert_eq!(b.hosts.lock().unwrap()[0].name, format!("edit-{i}"));
    }
    let stale_restore = Request {
        head: Some(stale.head),
        local: Some(stale.local),
        ..request(Action::Rollback)
    };
    assert!(matches!(sync_inner(&b,&stale_restore,connect),Err(e) if e==CHANGED));
    let r = inspect(&b)?;
    assert_eq!(r.head, 8);
    assert_eq!(r.versions.len(), 6);
    assert_eq!(
        fs::read_dir(b.cloud.active_dir().join("cloud-backups"))
            .unwrap()
            .count(),
        5
    );
    let rollback = Request {
        head: Some(8),
        version: Some(4),
        local: Some(r.local),
        ..request(Action::Rollback)
    };
    sync_inner(&b, &rollback, connect)?;
    sync(&a)?;
    sync(&b)?;
    for d in [&a, &b] {
        assert_eq!(d.hosts.lock().unwrap()[0].name, "edit-4");
        let r = inspect(d)?;
        assert_eq!(r.head, 9);
        assert_eq!(r.versions.len(), 6);
    }
    let mut s = connect(&a.hosts.lock().unwrap()[0])?;
    assert_eq!(remote::names(&mut s, "~/.sshdeck")?[0].name, "测试 空间");
    let target = b.cloud.status()?.target.unwrap();
    edit_local(
        &b,
        Edit::Create {
            name: "外出".into(),
            source: Some("测试 空间".into()),
        },
    )?;
    switch_local(&b, "外出")?;
    link_inner(
        &b,
        Link::Upload {
            local: "外出".into(),
            remote: remote("Travel"),
        },
        connect,
    )?;
    edit_local(
        &b,
        Edit::Create {
            name: "新环境".into(),
            source: None,
        },
    )?;
    switch_local(&b, "新环境")?;
    link_inner(
        &b,
        Link::Upload {
            local: "新环境".into(),
            remote: remote("新环境"),
        },
        connect,
    )?;
    switch_local(&b, "测试 空间")?;
    b.record_open(&target.host_id, "terminal", "Office", "", "");
    switch_local(&b, "外出")?;
    assert!(b.history.lock().unwrap().is_empty());
    assert_eq!(b.hosts.lock().unwrap()[0].name, "edit-4");
    {
        let mut hosts = b.hosts.lock().unwrap();
        hosts[0].name = "travel".into();
        b.persist_hosts(&hosts)?;
    }
    b.record_open(&target.host_id, "terminal", "Trip", "", "");
    switch_local(&b, "测试 空间")?;
    assert_eq!(b.history.lock().unwrap()[0].label, "Office");
    sync(&b)?;
    assert_eq!(inspect(&b)?.head, 9);
    switch_local(&b, "新环境")?;
    assert!(b.hosts.lock().unwrap().is_empty());
    assert_eq!(inspect(&b)?.head, 1);
    switch_local(&b, "外出")?;
    let b = AppState::in_directory(root.0.join("b"));
    assert_eq!(b.cloud.status()?.active.as_deref(), Some("外出"));
    assert_eq!(b.history.lock().unwrap()[0].label, "Trip");
    assert_eq!(b.hosts.lock().unwrap()[0].name, "travel");
    let latest = inspect(&b)?;
    assert_eq!(latest.head, 2);
    sync_inner(
        &b,
        &Request {
            head: Some(2),
            local: Some(latest.local),
            version: Some(1),
            ..request(Action::Rollback)
        },
        connect,
    )?;
    assert_eq!(b.hosts.lock().unwrap()[0].name, "edit-4");
    assert_eq!(inspect(&b)?.head, 3);
    switch_local(&b, "测试 空间")?;
    assert_eq!(inspect(&b)?.head, 9);
    let mut lib = b.cloud.inner.lock().unwrap().config.clone();
    lib.enabled = false;
    b.cloud.save(lib, None)?;
    switch_local(&b, "新环境")?;
    edit_local(
        &b,
        Edit::Unlink {
            name: "测试 空间".into(),
        },
    )?;
    switch_local(&b, "测试 空间")?;
    activate(&b, sync_inner(&b, &request(Action::Preview), connect)?)?;
    assert_eq!(b.cloud.status()?.active.as_deref(), Some("测试 空间"));
    assert!(inspect(&b).is_err());
    link_inner(&b, add("测试 空间"), connect)?;
    switch_local(&b, "测试 空间 (2)")?;
    assert_eq!(inspect(&b)?.head, 9);
    edit_local(
        &b,
        Edit::Rename {
            name: "测试 空间 (2)".into(),
            new: "Office".into(),
        },
    )?;
    assert_eq!(b.cloud.status()?.target.unwrap().name, "测试 空间");
    link_inner(
        &a,
        Link::Add {
            profiles: vec![remote("Travel"), remote("新环境")],
        },
        connect,
    )?;
    assert_eq!(a.cloud.status()?.profiles.len(), 3);
    // Updating a linked background profile leaves the local workspace alone.
    switch_local(&b, "默认配置")?;
    let local_sig = signature(&b.hosts.lock().unwrap());
    switch_local(&a, "Travel")?;
    {
        let mut hosts = a.hosts.lock().unwrap();
        hosts[0].name = "edited elsewhere".into();
        a.persist_hosts(&hosts)?;
    }
    sync(&a)?;
    sync(&b)?;
    assert_eq!(b.cloud.status()?.active.as_deref(), Some("默认配置"));
    assert_eq!(signature(&b.hosts.lock().unwrap()), local_sig);
    switch_local(&b, "外出")?;
    assert_eq!(b.hosts.lock().unwrap()[0].name, "edited elsewhere");
    assert_eq!(remote::names(&mut s, "~/.sshdeck")?.len(), 3);
    Ok(())
}
#[test]
fn local_profiles_need_no_server_and_preserve_last_workspace() -> Result<(), String> {
    let dir = Temp::new();
    let state = AppState::in_directory(dir.0.clone());
    assert_eq!(state.cloud.status()?.active.as_deref(), Some("默认配置"));
    assert!(dir.0.join("cloud.json").is_file());
    assert!(edit_local(
        &state,
        Edit::Delete {
            name: "默认配置".into()
        }
    )
    .is_err());
    edit_local(
        &state,
        Edit::Create {
            name: "新建".into(),
            source: None,
        },
    )?;
    switch_local(&state, "新建")?;
    assert!(edit_local(
        &state,
        Edit::Rename {
            name: "新建".into(),
            new: "默认配置".into()
        }
    )
    .is_err());
    let state = AppState::in_directory(dir.0.clone());
    assert_eq!(state.cloud.status()?.active.as_deref(), Some("新建"));
    switch_local(&state, "默认配置")?;
    edit_local(
        &state,
        Edit::Delete {
            name: "新建".into(),
        },
    )?;
    assert_eq!(state.cloud.status()?.profiles.len(), 1);
    assert!(state.cloud.status()?.target.is_none());
    Ok(())
}

#[test]
fn beta3_keeps_downloaded_profiles_and_turns_unchecked_caches_into_local_copies(
) -> Result<(), String> {
    let dir = Temp::new();
    let state = device(&dir.0, "Office");
    let profiles_dir = Uuid::new_v4();
    let hosts = state.hosts.lock().unwrap().clone();
    let sig = signature(&hosts);
    write_json(
        directory(&dir.0, Some(profiles_dir)).join("hosts.json"),
        &hosts,
    )?;
    write_json(
        dir.0.join("cloud.json"),
        &serde_json::json!({
            "enabled":true,"root":"~/.sshdeck","active":profiles_dir,"server":hosts[0],
            "profiles":[
                {"id":null,"name":"Home","selected":false,"protected":[],"head":3,"modified":40,"signature":sig,"dirty":false,"last_sync":50},
                {"id":profiles_dir,"name":"Office","selected":true,"protected":[],"head":7,"modified":60,"signature":sig,"dirty":true,"last_sync":70}
            ]
        }),
    )?;
    let state = AppState::in_directory(dir.0.clone());
    let status = state.cloud.status()?;
    assert!(status.enabled && status.dirty && status.head == 7);
    assert_eq!(status.active.as_deref(), Some("Office"));
    assert_eq!(status.profiles[1].remote.as_deref(), Some("Office"));
    assert!(status.profiles[0].remote.is_none());
    switch_local(&state, "Home")?;
    edit_local(
        &state,
        Edit::Unlink {
            name: "Office".into(),
        },
    )?;
    let state = AppState::in_directory(dir.0.clone());
    assert!(!state.cloud.status()?.enabled);
    let mut target = state.cloud.status()?.target.unwrap();
    target.root = "~/new-server-folder".into();
    configure(&state, target, false)?;
    switch_local(&state, "Office")?;
    assert_eq!(signature(&state.hosts.lock().unwrap()), sig);
    Ok(())
}
