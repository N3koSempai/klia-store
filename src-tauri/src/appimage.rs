//! Local AppImage library: scans a folder chosen by the user and launches the
//! files found in it. Nothing is installed or moved; the folder is only read.

use serde::Serialize;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// How deep below the chosen folder the scan goes (the folder itself is 0).
const MAX_DEPTH: usize = 3;
/// Safety cap so pointing at a huge tree can never freeze the UI.
const MAX_ENTRIES: usize = 500;

#[derive(Serialize, Debug, PartialEq)]
pub struct AppImageEntry {
    /// Absolute path of the file.
    path: String,
    file_name: String,
    /// Display name guessed from the file name.
    name: String,
    /// Version guessed from the file name; empty when none is recognizable.
    version: String,
    size: u64,
    executable: bool,
}

/// True when the file starts like an AppImage: an ELF binary whose padding
/// carries the `AI` marker followed by the type (1 or 2) at offset 8.
fn has_appimage_magic(path: &Path) -> bool {
    let mut header = [0u8; 11];
    let Ok(mut file) = fs::File::open(path) else {
        return false;
    };
    if file.read_exact(&mut header).is_err() {
        return false;
    }
    header[..4] == [0x7f, b'E', b'L', b'F']
        && header[8] == b'A'
        && header[9] == b'I'
        && (header[10] == 1 || header[10] == 2)
}

fn is_appimage_name(name: &str) -> bool {
    name.to_ascii_lowercase().ends_with(".appimage")
}

fn looks_like_version(token: &str) -> bool {
    let t = token.strip_prefix(['v', 'V']).unwrap_or(token);
    t.chars().next().is_some_and(|c| c.is_ascii_digit())
}

/// "Cetro-Browser-0.1.0-x86_64.AppImage" -> ("Cetro Browser", "0.1.0").
fn parse_name_version(file_name: &str) -> (String, String) {
    let stem = &file_name[..file_name.len() - ".AppImage".len()];
    let mut name_parts: Vec<&str> = Vec::new();
    let mut version = String::new();
    for token in stem.split(['-', '_']).filter(|t| !t.is_empty()) {
        if version.is_empty() && !name_parts.is_empty() && looks_like_version(token) {
            version = token.trim_start_matches(['v', 'V']).to_string();
            break;
        }
        name_parts.push(token);
    }
    let name = if name_parts.is_empty() {
        stem.to_string()
    } else {
        name_parts.join(" ")
    };
    (name, version)
}

#[cfg(unix)]
fn is_executable(meta: &fs::Metadata) -> bool {
    use std::os::unix::fs::PermissionsExt;
    meta.permissions().mode() & 0o111 != 0
}

#[cfg(not(unix))]
fn is_executable(_meta: &fs::Metadata) -> bool {
    false
}

fn scan_dir(dir: &Path, depth: usize, out: &mut Vec<AppImageEntry>) {
    if out.len() >= MAX_ENTRIES {
        return;
    }
    let Ok(read) = fs::read_dir(dir) else {
        return;
    };
    for entry in read.flatten() {
        if out.len() >= MAX_ENTRIES {
            return;
        }
        let file_name = entry.file_name().to_string_lossy().to_string();
        if file_name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        // `file_type` does not follow symlinks, so loops are impossible.
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_dir() {
            if depth < MAX_DEPTH {
                scan_dir(&path, depth + 1, out);
            }
        } else if kind.is_file() && is_appimage_name(&file_name) && has_appimage_magic(&path) {
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            let (name, version) = parse_name_version(&file_name);
            out.push(AppImageEntry {
                path: path.to_string_lossy().to_string(),
                file_name,
                name,
                version,
                size: meta.len(),
                executable: is_executable(&meta),
            });
        }
    }
}

/// Lists the AppImages found under `folder` (read-only).
#[tauri::command]
pub async fn scan_appimages(folder: String) -> Result<Vec<AppImageEntry>, String> {
    tokio::task::spawn_blocking(move || {
        let root = PathBuf::from(&folder);
        if !root.is_dir() {
            return Err("folder_missing".to_string());
        }
        let mut found = Vec::new();
        scan_dir(&root, 0, &mut found);
        Ok(found)
    })
    .await
    .map_err(|e| format!("Scan task failed: {}", e))?
}

/// Runs an AppImage detached from Klia Store. Only files that really are
/// AppImages are run, and the executable bit is set when it is missing (a
/// downloaded file usually lacks it).
#[tauri::command]
pub async fn launch_appimage(path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let file = PathBuf::from(&path);
        if !has_appimage_magic(&file) {
            return Err("not_an_appimage".to_string());
        }
        let is_flatpak = std::env::var("FLATPAK_ID").is_ok();

        // Command prefix: inside the sandbox the app must start on the host.
        let wrap = |program: &str| {
            if is_flatpak {
                let mut c = Command::new("flatpak-spawn");
                c.args(["--host", program]);
                c
            } else {
                Command::new(program)
            }
        };

        let chmod = wrap("chmod")
            .args(["u+x", &path])
            .status()
            .map_err(|e| format!("Failed to set permissions: {}", e))?;
        if !chmod.success() {
            return Err("chmod_failed".to_string());
        }

        let mut child = wrap(&path)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Failed to launch app: {}", e))?;
        // Reap the process when it exits so it doesn't linger as a zombie.
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        Ok(())
    })
    .await
    .map_err(|e| format!("Launch task failed: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_name_and_version() {
        assert_eq!(
            parse_name_version("Cetro-Browser-0.1.0-x86_64.AppImage"),
            ("Cetro Browser".into(), "0.1.0".into())
        );
        assert_eq!(
            parse_name_version("obsidian_v1.5.3.AppImage"),
            ("obsidian".into(), "1.5.3".into())
        );
    }

    #[test]
    fn keeps_whole_name_without_version() {
        assert_eq!(
            parse_name_version("Kdenlive.appimage"),
            ("Kdenlive".into(), "".into())
        );
    }

    #[test]
    fn a_leading_number_is_part_of_the_name() {
        assert_eq!(
            parse_name_version("2048-1.0.AppImage"),
            ("2048".into(), "1.0".into())
        );
    }

    #[test]
    fn detects_appimage_names_case_insensitively() {
        assert!(is_appimage_name("a.AppImage"));
        assert!(is_appimage_name("a.appimage"));
        assert!(!is_appimage_name("a.deb"));
    }
}
