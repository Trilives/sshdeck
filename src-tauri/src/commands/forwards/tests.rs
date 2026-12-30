use super::*;
use std::net::TcpListener;
use std::process::{Command, Stdio};

fn with_forward(mode: TunnelMode, run: impl FnOnce(&AppState, &Host, &Forward)) {
    let dir = std::env::temp_dir().join(format!("sshdeck-ports-{}", Uuid::new_v4()));
    let state = AppState::in_directory(dir.clone());
    let rule = Forward {
        mode,
        bind_port: "7900".into(),
        target_port: "8000".into(),
        ..Default::default()
    };
    let host = Host {
        forwards: vec![rule.clone()],
        ..Default::default()
    };
    state.hosts.lock().unwrap().push(host.clone());
    run(&state, &host, &rule);
    drop(state);
    let _ = std::fs::remove_dir_all(dir);
}

fn tunnel(host: &Host, rule: &Forward, running: bool) -> ManagedTunnel {
    // The subprocess waits on stdin so tests never need SSH or credentials.
    let child = running.then(|| {
        let mut command = Command::new("cmd.exe");
        crate::util::no_window(&mut command);
        command
            .args(["/D", "/Q"])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .unwrap()
    });
    ManagedTunnel {
        host: host.clone(),
        forward: rule.clone(),
        child,
        password: Some("fixture".into()),
        stop_requested: false,
        generation: 42,
    }
}

#[test]
fn stopped_rules_resolve_local_conflicts_and_cancel_pending_retries() {
    let listener = (17000..18000)
        .find_map(|port| TcpListener::bind(("127.0.0.1", port)).ok())
        .unwrap();
    let port = listener.local_addr().unwrap().port();
    for mode in [TunnelMode::Local, TunnelMode::Remote, TunnelMode::Dynamic] {
        with_forward(mode, |state, host, rule| {
            state
                .tunnels
                .lock()
                .unwrap()
                .insert(rule.id.clone(), tunnel(host, rule, false));
            let change = |port| {
                apply_port_change(state, &host.id, &rule.id, port, |_, _, _| {
                    panic!("unexpected start")
                })
            };
            assert!(change(0).is_err());
            let updated = change(port).unwrap();
            let forward = &updated.forwards[0];
            if mode == TunnelMode::Remote {
                assert_eq!(forward.bind_port, port.to_string());
            } else {
                assert!(forward.bind_port.parse::<u16>().unwrap() > port);
            }
            if mode == TunnelMode::Dynamic {
                assert_eq!(forward.target_port, rule.target_port);
            } else {
                assert_eq!(forward.target_port, port.to_string());
            }
            assert!(forward.keep_connected);
            assert!(state.tunnels.lock().unwrap().is_empty());
            let saved: Vec<Host> = crate::store::read_json(state.hosts_path()).unwrap();
            assert_eq!(saved[0].forwards[0].bind_port, forward.bind_port);
            assert_eq!(saved[0].forwards[0].target_port, forward.target_port);
        });
    }
}

#[test]
fn running_change_preserves_the_live_tunnel_on_error_then_updates_its_snapshot() {
    with_forward(TunnelMode::Local, |state, host, rule| {
        let active = tunnel(host, rule, true);
        let pid = active.child.as_ref().unwrap().id();
        state.tunnels.lock().unwrap().insert(rule.id.clone(), active);
        let failed = apply_port_change(state, &host.id, &rule.id, 9000, |_, _, _| Err("offline".into()));
        assert_eq!(failed.unwrap_err(), "offline");
        assert_eq!(
            state.find_forward(&host.id, &rule.id).unwrap().1.bind_port,
            "7900"
        );
        assert_eq!(
            state.tunnels.lock().unwrap()[&rule.id]
                .child
                .as_ref()
                .unwrap()
                .id(),
            pid
        );
        let updated = apply_port_change(state, &host.id, &rule.id, 9000, |host, rule, old| {
            assert_eq!(old.password.as_deref(), Some("fixture"));
            Ok(tunnel(host, rule, true))
        })
        .unwrap();
        let tunnels = state.tunnels.lock().unwrap();
        let current = &tunnels[&rule.id];
        assert_eq!(current.forward.bind_port, updated.forwards[0].bind_port);
        assert_eq!(current.forward.target_port, "9000");
        assert_ne!(current.child.as_ref().unwrap().id(), pid);
    });
}

#[test]
fn reused_listener_restores_the_old_target_and_cleans_up_if_restore_fails() {
    with_forward(TunnelMode::Remote, |state, host, rule| {
        state
            .tunnels
            .lock()
            .unwrap()
            .insert(rule.id.clone(), tunnel(host, rule, true));
        let failed = apply_port_change(state, &host.id, &rule.id, 7900, |host, rule, old| {
            assert!(old.child.is_none());
            if rule.target_port == "7900" {
                Err("connection failed".into())
            } else {
                Ok(tunnel(host, rule, true))
            }
        });
        assert_eq!(failed.unwrap_err(), "connection failed");
        assert_eq!(state.status_for(&rule.id), TunnelStatus::Running);
        assert_eq!(
            state.tunnels.lock().unwrap()[&rule.id].forward.target_port,
            "8000"
        );
        let failed = apply_port_change(state, &host.id, &rule.id, 7900, |_, _, _| Err("offline".into()));
        assert!(failed.is_err());
        assert!(state.tunnels.lock().unwrap().is_empty());
    });
}
