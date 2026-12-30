//! "Installing" an AppImage = adding it to the desktop's application menu: a
//! `.desktop` entry plus its icon under the user's XDG data directory. The
//! AppImage itself is never moved. Also finds and deletes the data an app
//! leaves behind.
//!
//! Inside the Flatpak the user's data directories are read-only, so everything
//! that writes runs on the host through `flatpak-spawn --host` (the same
//! permission already used to launch AppImages). Values are always handed to
//! the host shell as positional arguments, never interpolated into a script.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::Manager;

const ENTRY_PREFIX: &str = "klia-appimage-";

fn is_flatpak() -> bool {
    std::env::var("FLATPAK_ID").is_ok()
}

/// Runs a program on the host (through `flatpak-spawn` inside the sandbox).
pub(crate) fn host_command(program: &str) -> Command {
    if is_flatpak() {
        let mut c = Command::new("flatpak-spawn");
        c.args(["--host", program]);
        c
    } else {
        Command::new(program)
    }
}

fn run_host(program: &str, args: &[&str]) -> Result<String, String> {
    let output = host_command(program)
        .args(args)
        .output()
        .map_err(|e| format!("Failed to run {program}: {e}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

/// Runs a fixed shell script on the host; `args` become `$1`, `$2`…
pub(crate) fn host_sh(script: &str, args: &[&str]) -> Result<String, String> {
    let mut full = vec!["-c", script, "sh"];
    full.extend_from_slice(args);
    run_host("sh", &full)
}

pub(crate) fn host_home() -> Result<String, String> {
    if is_flatpak() {
        let out = host_sh("printf %s \"$HOME\"", &[])?;
        (!out.is_empty()).then_some(out).ok_or_else(|| "no_home".to_string())
    } else {
        std::env::var("HOME").map_err(|_| "no_home".to_string())
    }
}

// ---------------------------------------------------------------------------
// Host paths
// ---------------------------------------------------------------------------

/// Pieces of `/run/user/<uid>/doc/<id>/<name>[/rest]`, the path under which the
/// document portal shows a folder or file the user picked.
fn split_portal_path(path: &str) -> Option<(&str, &str, &str)> {
    let rest = path.strip_prefix("/run/user/")?;
    let rest = rest.split_once('/')?.1.strip_prefix("doc/")?;
    let (id, tail) = rest.split_once('/')?;
    let (name, remainder) = match tail.split_once('/') {
        Some((n, r)) => (n, r),
        None => (tail, ""),
    };
    (!id.is_empty() && !name.is_empty()).then_some((id, name, remainder))
}

/// Real host path for a portal path, given the output of
/// `flatpak documents --columns=id,origin`.
fn resolve_portal_path(path: &str, documents: &str) -> Option<String> {
    let (id, name, remainder) = split_portal_path(path)?;
    let origin = documents.lines().find_map(|line| {
        let (doc_id, origin) = line.split_once('\t')?;
        (doc_id == id).then_some(origin.trim_end())
    })?;
    let origin_name = Path::new(origin).file_name()?.to_str()?;
    if origin_name != name {
        return None;
    }
    Some(if remainder.is_empty() {
        origin.to_string()
    } else {
        format!("{}/{}", origin.trim_end_matches('/'), remainder)
    })
}

/// Resolves paths to what the host sees, asking the document portal at most
/// once per batch.
pub(crate) struct HostPaths {
    documents: Option<String>,
}

impl HostPaths {
    pub(crate) fn new() -> Self {
        Self { documents: None }
    }

    pub(crate) fn resolve(&mut self, path: &str) -> Result<String, String> {
        if !is_flatpak() || split_portal_path(path).is_none() {
            return Ok(path.to_string());
        }
        if self.documents.is_none() {
            self.documents = Some(
                run_host("flatpak", &["documents", "--columns=id,origin"])
                    .map_err(|_| "path_unresolved".to_string())?,
            );
        }
        resolve_portal_path(path, self.documents.as_deref().unwrap_or(""))
            .ok_or_else(|| "path_unresolved".to_string())
    }
}

/// Stable identifier of an entry, derived from the file's host path (FNV-1a).
fn entry_id(host_path: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in host_path.bytes() {
        hash ^= byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

pub(crate) fn valid_host_path(p: &str) -> bool {
    p.starts_with('/') && !p.chars().any(|c| c.is_control())
}

// ---------------------------------------------------------------------------
// Desktop entry
// ---------------------------------------------------------------------------

/// Free text for a desktop-file value: no control characters, bounded length.
fn clean_text(value: &str) -> String {
    value
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect::<String>()
        .trim()
        .chars()
        .take(200)
        .collect()
}

/// Quotes a program path for the `Exec` key: reserved characters are escaped
/// for the Exec grammar and then the backslashes again for the file format.
fn exec_quote(path: &str) -> String {
    let mut quoted = String::from("\"");
    for c in path.chars() {
        match c {
            '"' | '`' | '$' | '\\' => {
                quoted.push('\\');
                quoted.push(c);
            }
            '%' => quoted.push_str("%%"),
            _ => quoted.push(c),
        }
    }
    quoted.push('"');
    quoted.replace('\\', "\\\\")
}

fn build_desktop_entry(
    name: &str,
    comment: Option<&str>,
    categories: &[String],
    host_path: &str,
    icon: Option<&str>,
) -> String {
    let mut text = String::from("[Desktop Entry]\nType=Application\n");
    text.push_str(&format!("Name={}\n", clean_text(name)));
    if let Some(comment) = comment.map(clean_text).filter(|c| !c.is_empty()) {
        text.push_str(&format!("Comment={comment}\n"));
    }
    text.push_str(&format!("Exec={}\n", exec_quote(host_path)));
    // Hides the entry by itself if the file is moved or deleted.
    text.push_str(&format!("TryExec={}\n", clean_text(host_path)));
    if let Some(icon) = icon {
        text.push_str(&format!("Icon={}\n", clean_text(icon)));
    }
    text.push_str("Terminal=false\n");
    let cats: Vec<String> = categories
        .iter()
        .map(|c| c.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect())
        .filter(|c: &String| !c.is_empty())
        .collect();
    if !cats.is_empty() {
        text.push_str(&format!("Categories={};\n", cats.join(";")));
    }
    // Marks entries created by Klia Store, so only those are ever touched.
    text.push_str(&format!("X-Klia-Store-AppImage={}\n", clean_text(host_path)));
    text
}

// ---------------------------------------------------------------------------
// Commands: menu entry
// ---------------------------------------------------------------------------

fn check_appimage(path: &str) -> Result<(), String> {
    if crate::appimage::has_appimage_magic(Path::new(path)) {
        Ok(())
    } else {
        Err("not_an_appimage".to_string())
    }
}

/// Which of the given AppImages already have a menu entry made by us.
#[tauri::command]
pub async fn appimage_menu_state(paths: Vec<String>) -> Result<Vec<String>, String> {
    tokio::task::spawn_blocking(move || {
        let home = host_home()?;
        let dir = PathBuf::from(&home).join(".local/share/applications");
        let mut resolver = HostPaths::new();
        Ok(paths
            .into_iter()
            .filter(|path| {
                resolver
                    .resolve(path)
                    .map(|host| dir.join(format!("{ENTRY_PREFIX}{}.desktop", entry_id(&host))).is_file())
                    .unwrap_or(false)
            })
            .collect())
    })
    .await
    .map_err(|e| format!("Task failed: {e}"))?
}

/// Adds the AppImage to the desktop menu.
#[tauri::command]
pub async fn install_appimage_menu(
    app: tauri::AppHandle,
    path: String,
    name: String,
    comment: Option<String>,
    categories: Vec<String>,
    icon_path: Option<String>,
) -> Result<(), String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data directory: {e}"))?;
    tokio::task::spawn_blocking(move || {
        install_entry(&data_dir, &path, &name, comment.as_deref(), &categories, icon_path.as_deref())
    })
    .await
    .map_err(|e| format!("Task failed: {e}"))?
}

fn install_entry(
    data_dir: &Path,
    path: &str,
    name: &str,
    comment: Option<&str>,
    categories: &[String],
    icon_path: Option<&str>,
) -> Result<(), String> {
    check_appimage(path)?;
    let host_file = HostPaths::new().resolve(path)?;
    if !valid_host_path(&host_file) {
        return Err("path_unresolved".to_string());
    }
    let id = entry_id(&host_file);
    let home = host_home()?;

    // Icon: only files from our own cache are copied.
    let mut host_icon: Option<String> = None;
    if let Some(icon) = icon_path {
        let icon = Path::new(icon);
        let ext = icon
            .extension()
            .and_then(|e| e.to_str())
            .map(str::to_ascii_lowercase)
            .unwrap_or_default();
        let cache = fs::canonicalize(data_dir.join("cacheImages"))
            .unwrap_or_else(|_| data_dir.join("cacheImages"));
        let icon = fs::canonicalize(icon).unwrap_or_else(|_| icon.to_path_buf());
        let in_cache = icon.starts_with(&cache);
        if in_cache && matches!(ext.as_str(), "png" | "svg" | "jpg" | "jpeg" | "webp") {
            let target = format!("{home}/.local/share/icons/klia-appimage/{id}.{ext}");
            host_sh(
                "mkdir -p \"$(dirname \"$2\")\" && cp -f -- \"$1\" \"$2\"",
                &[&icon.to_string_lossy(), &target],
            )
            .map_err(|_| "write_failed".to_string())?;
            host_icon = Some(target);
        }
    }

    let entry = build_desktop_entry(name, comment, categories, &host_file, host_icon.as_deref());
    let staging = data_dir.join("appimage-menu");
    fs::create_dir_all(&staging).map_err(|_| "write_failed".to_string())?;
    let staged = staging.join(format!("{id}.desktop"));
    fs::write(&staged, entry).map_err(|_| "write_failed".to_string())?;

    let target = format!("{home}/.local/share/applications/{ENTRY_PREFIX}{id}.desktop");
    let result = host_sh(
        "chmod u+x -- \"$3\" && mkdir -p \"$(dirname \"$2\")\" && cp -f -- \"$1\" \"$2\" && chmod 644 -- \"$2\" \
         && { update-desktop-database \"$(dirname \"$2\")\" >/dev/null 2>&1 || true; }",
        &[&staged.to_string_lossy(), &target, &host_file],
    );
    let _ = fs::remove_file(&staged);
    result.map(|_| ()).map_err(|_| "write_failed".to_string())
}

fn remove_menu_entry(host_file: &str) -> Result<(), String> {
    let id = entry_id(host_file);
    host_sh(
        "rm -f -- \"$HOME/.local/share/applications/${1}.desktop\" ; \
         rm -f -- \"$HOME/.local/share/icons/klia-appimage/$2\".*",
        &[&format!("{ENTRY_PREFIX}{id}"), &id],
    )
    .map(|_| ())
    .map_err(|_| "write_failed".to_string())
}

/// Removes the AppImage's menu entry (and its icon). The file stays.
#[tauri::command]
pub async fn uninstall_appimage_menu(path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let host_file = HostPaths::new().resolve(&path)?;
        remove_menu_entry(&host_file)
    })
    .await
    .map_err(|e| format!("Task failed: {e}"))?
}

// ---------------------------------------------------------------------------
// App data
// ---------------------------------------------------------------------------

/// Directory names that must never be taken for an app's own data.
const GENERIC_NAMES: &[&str] = &[
    "applications", "autostart", "cache", "config", "dconf", "fontconfig", "fonts", "gnome",
    "gtk", "icons", "kde", "locale", "mesa", "mime", "nvidia", "pulse", "share", "systemd",
    "themes", "trash", "app", "apps", "appimage", "appimages", "data", "desktop", "documents",
    "downloads", "home", "local", "tmp", "user", "users", "games", "game", "steam",
];

/// Lowercase, letters and digits only: "Visual Studio" == "visual-studio".
fn normalize(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn usable_key(key: &str) -> bool {
    key.chars().count() >= 3 && !GENERIC_NAMES.contains(&key)
}

/// Names an app's data directory is likely to have.
fn data_keys(name: &str, file_name: &str) -> Vec<String> {
    let (from_file, _) = crate::appimage::parse_name_version(file_name);
    let mut keys: Vec<String> = [normalize(name), normalize(&from_file)]
        .into_iter()
        .filter(|k| usable_key(k))
        .collect();
    keys.dedup();
    keys
}

/// Children of a base directory whose normalized name equals one of the keys.
fn matching_children(children: &[String], keys: &[String]) -> Vec<String> {
    children
        .iter()
        .filter(|c| !c.is_empty() && !c.contains('/') && *c != "." && *c != "..")
        .filter(|c| keys.contains(&normalize(c)))
        .cloned()
        .collect()
}

#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct AppImageData {
    /// Absolute host path.
    path: String,
    /// "config" | "share" | "cache" | "portable"
    kind: &'static str,
    size_kb: u64,
}

const DATA_BASES: &[(&str, &str)] = &[
    (".config", "config"),
    (".local/share", "share"),
    (".cache", "cache"),
];

fn discover_data(host_file: &str, name: &str) -> Result<Vec<AppImageData>, String> {
    let file_name = Path::new(host_file)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let keys = data_keys(name, &file_name);
    let home = host_home()?;
    let mut found: Vec<(String, &'static str)> = Vec::new();

    if !keys.is_empty() {
        for (relative, kind) in DATA_BASES {
            let base = format!("{home}/{relative}");
            let listing = host_sh("ls -1A -- \"$1\" 2>/dev/null; true", &[&base])?;
            let children: Vec<String> = listing.lines().map(str::to_string).collect();
            for child in matching_children(&children, &keys) {
                found.push((format!("{base}/{child}"), kind));
            }
        }
    }
    // Portable mode: folders AppImages keep right next to the file.
    for suffix in [".home", ".config"] {
        let candidate = format!("{host_file}{suffix}");
        if host_sh("test -d \"$1\"", &[&candidate]).is_ok() {
            found.push((candidate, "portable"));
        }
    }

    Ok(found
        .into_iter()
        .map(|(path, kind)| {
            let size_kb = host_sh("du -sk -- \"$1\" 2>/dev/null | cut -f1", &[&path])
                .ok()
                .and_then(|s| s.trim().parse().ok())
                .unwrap_or(0);
            AppImageData { path, kind, size_kb }
        })
        .collect())
}

/// Data folders the app seems to have created (read-only; nothing is touched).
#[tauri::command]
pub async fn find_appimage_data(path: String, name: String) -> Result<Vec<AppImageData>, String> {
    tokio::task::spawn_blocking(move || {
        let host_file = HostPaths::new().resolve(&path)?;
        discover_data(&host_file, &name)
    })
    .await
    .map_err(|e| format!("Task failed: {e}"))?
}

#[derive(Serialize, Debug, Default)]
pub struct DeleteReport {
    file_deleted: bool,
    data_deleted: Vec<String>,
    failed: Vec<String>,
}

/// Deletes the AppImage, its menu entry and the chosen data folders. The
/// folders must be among those `find_appimage_data` reports now: whatever else
/// the caller sends is ignored.
#[tauri::command]
pub async fn delete_appimage(
    path: String,
    name: String,
    data_paths: Vec<String>,
) -> Result<DeleteReport, String> {
    tokio::task::spawn_blocking(move || {
        check_appimage(&path)?;
        let host_file = HostPaths::new().resolve(&path)?;
        if !valid_host_path(&host_file) {
            return Err("path_unresolved".to_string());
        }
        let allowed: Vec<AppImageData> = discover_data(&host_file, &name)?;
        let mut report = DeleteReport::default();

        let _ = remove_menu_entry(&host_file);
        // The file goes first: if it cannot be removed, nothing else is lost.
        if host_sh("rm -f -- \"$1\"", &[&host_file]).is_err() {
            report.failed.push(host_file);
            return Ok(report);
        }
        report.file_deleted = true;

        for wanted in data_paths {
            if !allowed.iter().any(|d| d.path == wanted) {
                continue;
            }
            match host_sh("rm -rf -- \"$1\"", &[&wanted]) {
                Ok(_) => report.data_deleted.push(wanted),
                Err(_) => report.failed.push(wanted),
            }
        }
        Ok(report)
    })
    .await
    .map_err(|e| format!("Task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    const DOCS: &str = "133686b6\t/home/u/Documentos/emulador\nabcd1234\t/home/u/Descargas/App.AppImage\n";

    #[test]
    fn resolves_a_file_inside_a_granted_folder() {
        assert_eq!(
            resolve_portal_path("/run/user/1000/doc/133686b6/emulador/Cemu-2.6.AppImage", DOCS).as_deref(),
            Some("/home/u/Documentos/emulador/Cemu-2.6.AppImage")
        );
        assert_eq!(
            resolve_portal_path("/run/user/1000/doc/133686b6/emulador/sub/dir/a.AppImage", DOCS).as_deref(),
            Some("/home/u/Documentos/emulador/sub/dir/a.AppImage")
        );
    }

    #[test]
    fn resolves_a_single_granted_file_and_the_folder_itself() {
        assert_eq!(
            resolve_portal_path("/run/user/1000/doc/abcd1234/App.AppImage", DOCS).as_deref(),
            Some("/home/u/Descargas/App.AppImage")
        );
        assert_eq!(
            resolve_portal_path("/run/user/1000/doc/133686b6/emulador", DOCS).as_deref(),
            Some("/home/u/Documentos/emulador")
        );
    }

    #[test]
    fn refuses_unknown_documents_and_mismatched_names() {
        assert_eq!(resolve_portal_path("/run/user/1000/doc/zzzz/x/y", DOCS), None);
        assert_eq!(resolve_portal_path("/run/user/1000/doc/133686b6/otra/a.AppImage", DOCS), None);
        assert_eq!(resolve_portal_path("/home/u/a.AppImage", DOCS), None);
    }

    #[test]
    fn entry_ids_are_stable_and_distinct() {
        assert_eq!(entry_id("/a/b.AppImage"), entry_id("/a/b.AppImage"));
        assert_ne!(entry_id("/a/b.AppImage"), entry_id("/a/c.AppImage"));
        assert_eq!(entry_id("/a/b.AppImage").len(), 16);
    }

    #[test]
    fn quotes_exec_paths() {
        assert_eq!(exec_quote("/home/u/My Apps/a.AppImage"), "\"/home/u/My Apps/a.AppImage\"");
        assert_eq!(exec_quote("/x/a\"b$c%d"), "\"/x/a\\\\\"b\\\\$c%%d\"");
    }

    #[test]
    fn builds_a_clean_desktop_entry() {
        let entry = build_desktop_entry(
            "Cemu\nExec=evil",
            Some("Wii U emulator"),
            &["Game".into(), "Emulator;X".into(), "".into()],
            "/home/u/emulador/Cemu.AppImage",
            Some("/home/u/.local/share/icons/klia-appimage/ab.png"),
        );
        assert!(entry.contains("Name=Cemu Exec=evil\n"));
        assert_eq!(entry.matches("\nExec=").count(), 1);
        assert!(entry.contains("Exec=\"/home/u/emulador/Cemu.AppImage\"\n"));
        assert!(entry.contains("TryExec=/home/u/emulador/Cemu.AppImage\n"));
        assert!(entry.contains("Categories=Game;EmulatorX;\n"));
        assert!(entry.contains("X-Klia-Store-AppImage=/home/u/emulador/Cemu.AppImage\n"));
    }

    #[test]
    fn matches_data_directories_conservatively() {
        let keys = data_keys("Cemu", "Cemu-2.6-x86_64.AppImage");
        assert_eq!(keys, vec!["cemu".to_string()]);
        let children: Vec<String> = ["Cemu", "cemu", "cemu-old", "Chrome", "applications"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(matching_children(&children, &keys), vec!["Cemu", "cemu"]);
        // generic or too-short names produce no keys at all
        assert!(data_keys("App", "App.AppImage").is_empty());
        assert!(data_keys("Games", "games.AppImage").is_empty());
        assert!(data_keys("QT", "qt.AppImage").is_empty());
    }

    #[test]
    fn spaces_and_dashes_do_not_hide_a_match() {
        let keys = data_keys("Visual Studio Code", "VSCode.AppImage");
        let children: Vec<String> = ["visual-studio-code", "VSCode", "Code"].iter().map(|s| s.to_string()).collect();
        assert_eq!(matching_children(&children, &keys), vec!["visual-studio-code", "VSCode"]);
    }
}
