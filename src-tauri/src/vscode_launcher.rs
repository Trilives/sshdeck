//! Locate and launch VS Code on Windows. Kept separate from Remote-SSH history/config logic.

use std::path::PathBuf;
use std::process::Command;

use crate::util::no_window;

/// How to launch VS Code: call `Code.exe` directly, or fall back to `cmd /c code.cmd`.
struct CodeLauncher {
    program: PathBuf,
    prefix: Vec<String>,
}

pub fn available() -> bool {
    code_launcher().is_some()
}

/// Open a connected remote window with no folder.
pub fn open_remote_window(authority: &str) -> Result<(), String> {
    launch(["--remote".to_string(), format!("ssh-remote+{authority}")])
}

/// Open a remote directory using the CLI form documented by VS Code.
/// A trailing slash forces VS Code to treat a dotted path as a folder rather than guessing it is a file.
pub fn open_remote_folder(authority: &str, path: &str) -> Result<(), String> {
    let folder = if path.ends_with('/') {
        path.to_string()
    } else {
        format!("{path}/")
    };
    launch([
        "--remote".to_string(),
        format!("ssh-remote+{authority}"),
        folder,
    ])
}

fn launch<const N: usize>(args: [String; N]) -> Result<(), String> {
    let launcher = code_launcher().ok_or_else(|| "VS Code not found.".to_string())?;
    let mut command = Command::new(&launcher.program);
    command.args(&launcher.prefix).args(args);
    no_window(&mut command);
    command.spawn().map_err(|err| err.to_string())?;
    Ok(())
}

/// Locate how to launch VS Code: prefer `Code.exe` (including registry probing, so non-standard drive installs work),
/// falling back to `cmd /c code.cmd`.
fn code_launcher() -> Option<CodeLauncher> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    for var in ["LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(base) = std::env::var_os(var) {
            candidates.push(
                PathBuf::from(&base)
                    .join("Programs")
                    .join("Microsoft VS Code")
                    .join("Code.exe"),
            );
            candidates.push(
                PathBuf::from(&base)
                    .join("Microsoft VS Code")
                    .join("Code.exe"),
            );
        }
    }
    let direct = |program| CodeLauncher {
        program,
        prefix: Vec::new(),
    };
    if let Some(exe) = candidates.into_iter().find(|p| p.is_file()) {
        return Some(direct(exe));
    }
    // Stop at the first usable install. In particular, don't probe slow PATH
    // entries or start a registry subprocess for a standard installation.
    let mut script = None;
    if let Some(path) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path) {
            let exe = dir.join("code.exe");
            if exe.is_file() {
                return Some(direct(exe));
            }
            let cmd = dir.join("code.cmd");
            let has_cmd = cmd.is_file();
            if has_cmd || dir.join("code").is_file() {
                if let Some(exe) = dir
                    .parent()
                    .map(|p| p.join("Code.exe"))
                    .filter(|p| p.is_file())
                {
                    return Some(direct(exe));
                }
                if has_cmd {
                    script.get_or_insert(cmd);
                }
            }
        }
    }
    #[cfg(windows)]
    if let Some(exe) = find_code_via_registry() {
        return Some(direct(exe));
    }
    script.map(|path| CodeLauncher {
        program: PathBuf::from("cmd"),
        prefix: vec!["/c".to_string(), path.to_string_lossy().into_owned()],
    })
}

#[cfg(windows)]
fn find_code_via_registry() -> Option<PathBuf> {
    use winreg::{
        enums::{HKEY_CLASSES_ROOT, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE},
        RegKey,
    };
    let keys = [
        (HKEY_CLASSES_ROOT, r"vscode\shell\open\command", ""),
        (
            HKEY_CURRENT_USER,
            r"Software\Classes\vscode\shell\open\command",
            "",
        ),
        (
            HKEY_CURRENT_USER,
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{771FD6B0-FA20-440A-A002-3B3BAC16DC50}_is1",
            "DisplayIcon",
        ),
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{EA457B21-F73E-494C-ACAB-524FDE069978}_is1",
            "DisplayIcon",
        ),
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\{EA457B21-F73E-494C-ACAB-524FDE069978}_is1",
            "DisplayIcon",
        ),
    ];
    keys.into_iter().find_map(|(root, key, name)| {
        let value: String = RegKey::predef(root)
            .open_subkey(key)
            .ok()?
            .get_value(name)
            .ok()?;
        let path = value.trim_start().trim_start_matches('"');
        let end = path.to_ascii_lowercase().find("code.exe")? + "code.exe".len();
        let candidate = PathBuf::from(&path[..end]);
        candidate.is_file().then_some(candidate)
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn remote_folder_gets_trailing_slash() {
        let path = "/srv/project.with.dot";
        let folder = if path.ends_with('/') {
            path.to_string()
        } else {
            format!("{path}/")
        };
        assert_eq!(folder, "/srv/project.with.dot/");
    }
}
