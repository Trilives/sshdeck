use std::collections::HashMap;
use std::process::{Command, Stdio};

use crate::state::AppState;
use crate::util::no_window;

pub enum PortConflict {
    /// Port is used by another running forward in this app; carries that forward's name.
    Internal { forward_name: String },
    /// Port is used by another local process; look up the name only when displaying an error.
    External { pid: u32 },
}

impl PortConflict {
    pub fn message(&self, zh: bool, port: &str) -> String {
        match self {
            PortConflict::Internal { forward_name } => {
                if zh {
                    format!("端口 {port} 已被本应用的转发「{forward_name}」占用。")
                } else {
                    format!("Port {port} is already used by this app's forward \"{forward_name}\".")
                }
            }
            PortConflict::External { pid } => {
                let process =
                    process_name(&pid.to_string()).unwrap_or_else(|| "unknown".to_string());
                if zh {
                    format!("端口 {port} 已被进程 {process} (PID {pid}) 占用。")
                } else {
                    format!("Port {port} is in use by {process} (PID {pid}).")
                }
            }
        }
    }
}

/// Take one snapshot even if many consecutive ports are busy.
pub fn find_free_port(
    state: &AppState,
    start_port: &str,
    exclude_forward_id: &str,
) -> Option<String> {
    let start = start_port.trim().parse::<u16>().ok()?;
    let occupied = occupied_ports(state, exclude_forward_id);
    next_free(start, &occupied).map(|port| port.to_string())
}

fn next_free(start: u16, occupied: &HashMap<u16, PortConflict>) -> Option<u16> {
    (start..=u16::MAX)
        .take(200)
        .find(|port| !occupied.contains_key(port))
}

pub fn detect_conflict(
    state: &AppState,
    port: &str,
    exclude_forward_id: &str,
) -> Option<PortConflict> {
    let port = port.trim().parse::<u16>().ok()?;
    occupied_ports(state, exclude_forward_id).remove(&port)
}

fn occupied_ports(state: &AppState, exclude_forward_id: &str) -> HashMap<u16, PortConflict> {
    let mut occupied = HashMap::new();
    let mut own_listener = None;
    if let Ok(mut tunnels) = state.tunnels.lock() {
        for (id, tunnel) in tunnels.iter_mut() {
            if !tunnel.forward.binds_local_port() {
                continue;
            }
            let Some(child) = tunnel.child.as_mut() else {
                continue;
            };
            if !matches!(child.try_wait(), Ok(None)) {
                continue;
            }
            let Ok(port) = tunnel.forward.bind_port.trim().parse::<u16>() else {
                continue;
            };
            if id == exclude_forward_id {
                own_listener = Some((port, child.id()));
            } else {
                occupied.insert(
                    port,
                    PortConflict::Internal {
                        forward_name: tunnel.forward.name.clone(),
                    },
                );
            }
        }
    }
    if let Some(text) = capture("netstat", &["-ano"]) {
        add_listeners(&mut occupied, &text, own_listener);
    }
    occupied
}

/// Only ignore the exact listener being replaced. Another PID on the same port still counts.
fn add_listeners(
    occupied: &mut HashMap<u16, PortConflict>,
    text: &str,
    own_listener: Option<(u16, u32)>,
) {
    for line in text.lines() {
        let fields: Vec<_> = line.split_whitespace().collect();
        let [protocol, local, _, status, pid, ..] = fields.as_slice() else {
            continue;
        };
        if !protocol.eq_ignore_ascii_case("TCP") || !status.eq_ignore_ascii_case("LISTENING") {
            continue;
        }
        let Some((_, port)) = local.rsplit_once(':') else {
            continue;
        };
        let (Ok(port), Ok(pid)) = (port.parse::<u16>(), pid.parse::<u32>()) else {
            continue;
        };
        if own_listener != Some((port, pid)) {
            occupied
                .entry(port)
                .or_insert(PortConflict::External { pid });
        }
    }
}

/// Capture a helper command's stdout, returning None if the program can't be launched.
fn capture(program: &str, args: &[&str]) -> Option<String> {
    let mut command = Command::new(program);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    no_window(&mut command);
    let output = command.output().ok()?;
    Some(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Look up the process name for a PID via `tasklist`.
fn process_name(pid: &str) -> Option<String> {
    let filter = format!("PID eq {pid}");
    let text = capture("tasklist", &["/FI", filter.as_str(), "/FO", "CSV", "/NH"])?;
    let first = text.lines().next()?.trim();
    // Looks like: "chrome.exe","1234","Console","1","123,456 K"
    let name = first.split(',').next()?.trim().trim_matches('"');
    if name.is_empty() || name.eq_ignore_ascii_case("INFO:") {
        None
    } else {
        Some(name.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn increment_past_local_listeners_but_allow_reusing_our_own_port() {
        let text = "TCP 0.0.0.0:8000 0.0.0.0:0 LISTENING 1234
                    TCP [::]:8001 [::]:0 LISTENING 5678
                    TCP 127.0.0.1:8002 127.0.0.1:3456 ESTABLISHED 1234
                    UDP 0.0.0.0:8002 *:* 1234";
        let mut ports = HashMap::new();
        add_listeners(&mut ports, text, Some((8000, 1234)));
        assert_eq!(next_free(8000, &ports), Some(8000));
        add_listeners(
            &mut ports,
            "TCP 127.0.0.1:8000 0.0.0.0:0 LISTENING 9876",
            Some((8000, 1234)),
        );
        assert_eq!(next_free(8000, &ports), Some(8002));
    }

    #[test]
    fn port_increment_never_wraps_at_65535() {
        let mut ports = HashMap::new();
        assert_eq!(next_free(65535, &ports), Some(65535));
        ports.insert(65535, PortConflict::External { pid: 42 });
        assert_eq!(next_free(65535, &ports), None);
    }
}
