//! Local AppImage library: scans a folder chosen by the user and launches the
//! files found in it. Nothing is installed or moved; the folder is only read.

use backhand::{FilesystemReader, InnerNode, Node, SquashfsFileReader};
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::{BufReader, Read};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use tauri::Manager;

use crate::image_cache::canonical_path_string;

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
    /// Modification time (seconds since the epoch); with `size` it tells a
    /// replaced file from the one that was verified.
    modified: u64,
    executable: bool,
}

/// True when the file is an AppImage: an ELF binary carrying the `AI` marker
/// plus the type (1 or 2) at offset 8, or, for images from older runtimes that
/// lack the marker, one with a squashfs right after the ELF sections.
pub(crate) fn has_appimage_magic(path: &Path) -> bool {
    let mut header = [0u8; 11];
    let Ok(mut file) = fs::File::open(path) else {
        return false;
    };
    if file.read_exact(&mut header).is_err() {
        return false;
    }
    if header[..4] != [0x7f, b'E', b'L', b'F'] {
        return false;
    }
    let marked = header[8] == b'A' && header[9] == b'I' && (header[10] == 1 || header[10] == 2);
    marked || squashfs_offset(path).is_some()
}

fn is_appimage_name(name: &str) -> bool {
    name.to_ascii_lowercase().ends_with(".appimage")
}

fn looks_like_version(token: &str) -> bool {
    let t = token.strip_prefix(['v', 'V']).unwrap_or(token);
    t.chars().next().is_some_and(|c| c.is_ascii_digit())
}

/// "Cetro-Browser-0.1.0-x86_64.AppImage" -> ("Cetro Browser", "0.1.0").
pub(crate) fn parse_name_version(file_name: &str) -> (String, String) {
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
                modified: meta
                    .modified()
                    .ok()
                    .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
                    .map_or(0, |d| d.as_secs()),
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

// ---------------------------------------------------------------------------
// Metadata (name, version, icon) read straight out of the image. An AppImage
// type 2 is an ELF runtime followed by a squashfs; we read that squashfs
// ourselves, so nothing is executed or mounted.
// ---------------------------------------------------------------------------

/// Cap for any single file pulled out of the image.
const MAX_ICON_BYTES: u64 = 4 * 1024 * 1024;
const MAX_DESKTOP_BYTES: u64 = 64 * 1024;
const MAX_METAINFO_BYTES: u64 = 256 * 1024;
const MAX_SYMLINK_HOPS: usize = 8;

#[derive(Serialize, Debug, Default, PartialEq)]
pub struct AppImageMeta {
    name: Option<String>,
    version: Option<String>,
    comment: Option<String>,
    categories: Vec<String>,
    /// Absolute path of the icon copied into the app cache.
    icon_path: Option<String>,
    /// `owner/repo` on GitHub, from the update information in the ELF header.
    /// Available even for images whose file system cannot be read.
    github_repo: Option<String>,
    /// Repository named by the image's AppStream metadata. Written by the file
    /// itself, so it is only offered as a suggestion.
    suggested_repo: Option<String>,
}

/// Where the squashfs starts: right after the ELF section header table, which
/// is the last thing the runtime contains. `header` holds the first 64 bytes.
fn squashfs_offset_from_header(header: &[u8; 64]) -> Option<u64> {
    if header[..4] != [0x7f, b'E', b'L', b'F'] || header[5] != 1 {
        return None; // not ELF, or not little-endian
    }
    let u16_at = |i: usize| u16::from_le_bytes([header[i], header[i + 1]]) as u64;
    match header[4] {
        2 => {
            let shoff = u64::from_le_bytes(header[0x28..0x30].try_into().ok()?);
            shoff.checked_add(u16_at(0x3A).checked_mul(u16_at(0x3C))?)
        }
        1 => {
            let shoff = u32::from_le_bytes(header[0x20..0x24].try_into().ok()?) as u64;
            shoff.checked_add(u16_at(0x2E).checked_mul(u16_at(0x30))?)
        }
        _ => None,
    }
}

/// End of the furthest section's data. Newer runtimes keep debug data after
/// the section header table, so the table's end alone can point into the middle
/// of the runtime. `table` is the raw section header table.
fn sections_end(class: u8, table: &[u8], entsize: usize) -> u64 {
    const SHT_NOBITS: u32 = 8;
    let mut end = 0u64;
    if entsize == 0 {
        return end;
    }
    for entry in table.chunks_exact(entsize) {
        let parsed = match class {
            2 if entry.len() >= 0x28 => Some((
                u32::from_le_bytes(entry[4..8].try_into().unwrap()),
                u64::from_le_bytes(entry[0x18..0x20].try_into().unwrap()),
                u64::from_le_bytes(entry[0x20..0x28].try_into().unwrap()),
            )),
            1 if entry.len() >= 0x18 => Some((
                u32::from_le_bytes(entry[4..8].try_into().unwrap()),
                u32::from_le_bytes(entry[0x10..0x14].try_into().unwrap()) as u64,
                u32::from_le_bytes(entry[0x14..0x18].try_into().unwrap()) as u64,
            )),
            _ => None,
        };
        if let Some((kind, offset, size)) = parsed {
            if kind != SHT_NOBITS {
                end = end.max(offset.saturating_add(size));
            }
        }
    }
    end
}

fn squashfs_offset(path: &Path) -> Option<u64> {
    use std::io::{Seek, SeekFrom};
    let mut file = fs::File::open(path).ok()?;
    let mut header = [0u8; 64];
    file.read_exact(&mut header).ok()?;
    let table_end = squashfs_offset_from_header(&header)?;

    // Read the section header table to find where section data really ends.
    let (shoff, entsize, num) = if header[4] == 2 {
        (
            u64::from_le_bytes(header[0x28..0x30].try_into().ok()?),
            u16::from_le_bytes([header[0x3A], header[0x3B]]) as usize,
            u16::from_le_bytes([header[0x3C], header[0x3D]]) as usize,
        )
    } else {
        (
            u32::from_le_bytes(header[0x20..0x24].try_into().ok()?) as u64,
            u16::from_le_bytes([header[0x2E], header[0x2F]]) as usize,
            u16::from_le_bytes([header[0x30], header[0x31]]) as usize,
        )
    };
    let mut table = vec![0u8; entsize.checked_mul(num)?];
    // A runtime's table is tiny; refuse absurd sizes from a corrupt header.
    if table.len() > 1024 * 1024 {
        return None;
    }
    file.seek(SeekFrom::Start(shoff)).ok()?;
    file.read_exact(&mut table).ok()?;
    let offset = table_end.max(sections_end(header[4], &table, entsize));

    // Confirm the squashfs magic ("hsqs") is really there; type 1 images
    // (ISO 9660) and unusual runtimes fail here and simply get no metadata.
    file.seek(SeekFrom::Start(offset)).ok()?;
    let mut magic = [0u8; 4];
    file.read_exact(&mut magic).ok()?;
    (&magic == b"hsqs").then_some(offset)
}

/// Lexically normalizes a path inside the image into a root-relative form
/// ("/a/./b/../c" -> "/a/c"), never escaping the root.
fn normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::from("/");
    for component in path.components() {
        match component {
            Component::Normal(c) => out.push(c),
            Component::ParentDir => {
                out.pop();
            }
            _ => {}
        }
    }
    out
}

/// Target of a symlink found at `link_path`, relative links resolved against
/// its directory and absolute ones read as image-root-relative.
fn resolve_link(link_path: &Path, target: &Path) -> PathBuf {
    if target.is_absolute() {
        normalize(target)
    } else {
        normalize(&link_path.parent().unwrap_or(Path::new("/")).join(target))
    }
}

/// Image extension from the first bytes, or `None` when it is not a format the
/// UI can show. Content decides, not the name.
fn sniff_image_ext(data: &[u8]) -> Option<&'static str> {
    if data.starts_with(&[0x89, b'P', b'N', b'G']) {
        Some("png")
    } else if data.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("jpg")
    } else if data.len() > 12 && &data[..4] == b"RIFF" && &data[8..12] == b"WEBP" {
        Some("webp")
    } else {
        let head = String::from_utf8_lossy(&data[..data.len().min(1024)]);
        head.contains("<svg").then_some("svg")
    }
}

#[derive(Debug, Default, PartialEq)]
struct DesktopEntry {
    name: Option<String>,
    comment: Option<String>,
    icon: Option<String>,
    version: Option<String>,
    categories: Vec<String>,
}

/// Reads the unlocalized keys of the `[Desktop Entry]` group.
fn parse_desktop(text: &str) -> DesktopEntry {
    let mut entry = DesktopEntry::default();
    let mut in_main = false;
    for line in text.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            in_main = line == "[Desktop Entry]";
            continue;
        }
        if !in_main {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let value = value.trim();
        if value.is_empty() {
            continue;
        }
        match key.trim() {
            "Name" => entry.name = Some(value.to_string()),
            "Comment" => entry.comment = Some(value.to_string()),
            "Icon" => entry.icon = Some(value.to_string()),
            "X-AppImage-Version" => entry.version = Some(value.to_string()),
            "Categories" => {
                entry.categories = value
                    .split(';')
                    .filter(|c| !c.is_empty())
                    .map(str::to_string)
                    .collect()
            }
            _ => {}
        }
    }
    entry
}

type FileIndex<'a> = HashMap<PathBuf, &'a Node<SquashfsFileReader>>;

/// Reads a file from the image following symlinks, up to `limit` bytes.
/// Returns `None` when it is missing, not a regular file, or larger than that.
fn read_image_file(
    fs: &FilesystemReader,
    index: &FileIndex,
    path: &Path,
    limit: u64,
) -> Option<Vec<u8>> {
    let mut current = normalize(path);
    for _ in 0..=MAX_SYMLINK_HOPS {
        let node = index.get(&current)?;
        match &node.inner {
            InnerNode::Symlink(link) => current = resolve_link(&current, &link.link),
            InnerNode::File(file) => {
                let mut data = Vec::new();
                fs.file(file)
                    .reader()
                    .take(limit + 1)
                    .read_to_end(&mut data)
                    .ok()?;
                return (data.len() as u64 <= limit).then_some(data);
            }
            _ => return None,
        }
    }
    None
}

type IconData = Option<(Vec<u8>, &'static str)>;

fn read_metadata(path: &Path) -> Option<(DesktopEntry, IconData, Option<String>)> {
    let offset = squashfs_offset(path)?;
    let file = fs::File::open(path).ok()?;
    let fs = FilesystemReader::from_reader_with_offset(BufReader::new(file), offset).ok()?;
    let index: FileIndex = fs.files().map(|n| (normalize(&n.fullpath), n)).collect();

    // The desktop file sits at the image root.
    let desktop_path = index
        .keys()
        .filter(|p| p.parent() == Some(Path::new("/")))
        .filter(|p| p.extension().is_some_and(|e| e == "desktop"))
        .min()?
        .clone();
    let desktop = read_image_file(&fs, &index, &desktop_path, MAX_DESKTOP_BYTES)
        .map(|b| parse_desktop(&String::from_utf8_lossy(&b)))
        .unwrap_or_default();

    let mut candidates: Vec<PathBuf> = vec![PathBuf::from("/.DirIcon")];
    if let Some(icon) = desktop.icon.as_deref().filter(|i| !i.contains('/')) {
        for ext in ["png", "svg"] {
            candidates.push(PathBuf::from(format!("/{icon}.{ext}")));
        }
        for size in ["512x512", "256x256", "128x128", "scalable"] {
            for ext in ["png", "svg"] {
                candidates.push(PathBuf::from(format!(
                    "/usr/share/icons/hicolor/{size}/apps/{icon}.{ext}"
                )));
            }
        }
    }
    let icon = candidates.iter().find_map(|candidate| {
        let data = read_image_file(&fs, &index, candidate, MAX_ICON_BYTES)?;
        let ext = sniff_image_ext(&data)?;
        Some((data, ext))
    });

    // AppStream metadata (optional) may name the project's repository.
    let mut metainfo = String::new();
    for path in index.keys().filter(|p| {
        let dir = p.parent();
        (dir == Some(Path::new("/usr/share/metainfo"))
            || dir == Some(Path::new("/usr/share/appdata")))
            && p.extension().is_some_and(|e| e == "xml")
    }).take(3) {
        if let Some(bytes) = read_image_file(&fs, &index, path, MAX_METAINFO_BYTES) {
            metainfo.push_str(&String::from_utf8_lossy(&bytes));
        }
    }
    let suggested = crate::appimage_verify::github_repo_from_text(&metainfo);
    Some((desktop, icon, suggested))
}

/// Reads name, version, categories and icon from inside an AppImage without
/// running it. The icon is copied into the app cache (keyed by path, size and
/// modification time, so a replaced file refreshes it).
#[tauri::command]
pub async fn get_appimage_meta(
    app: tauri::AppHandle,
    path: String,
) -> Result<AppImageMeta, String> {
    let cache_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data directory: {}", e))?
        .join("cacheImages");

    tokio::task::spawn_blocking(move || {
        let file = PathBuf::from(&path);
        if !has_appimage_magic(&file) {
            return Err("not_an_appimage".to_string());
        }
        let meta = fs::metadata(&file).map_err(|e| format!("Cannot read file: {}", e))?;
        // The origin lives in the ELF header, so it is known even when the
        // file system inside (e.g. DwarFS) cannot be read.
        let github_repo = crate::appimage_verify::read_origin(&file)
            .map(|o| format!("{}/{}", o.owner, o.repo));
        let Some((desktop, icon, suggested_repo)) = read_metadata(&file) else {
            return Ok(AppImageMeta {
                github_repo,
                ..AppImageMeta::default()
            });
        };

        let icon_path = match icon {
            Some((data, ext)) => {
                let mut hasher = std::collections::hash_map::DefaultHasher::new();
                path.hash(&mut hasher);
                meta.len().hash(&mut hasher);
                meta.modified().ok().hash(&mut hasher);
                let dest = cache_dir.join(format!("appimage-{:016x}.{ext}", hasher.finish()));
                if !dest.exists() {
                    fs::create_dir_all(&cache_dir)
                        .and_then(|_| fs::write(&dest, &data))
                        .map_err(|e| format!("Failed to cache icon: {}", e))?;
                }
                Some(canonical_path_string(&dest))
            }
            None => None,
        };

        Ok(AppImageMeta {
            name: desktop.name,
            version: desktop.version,
            comment: desktop.comment,
            categories: desktop.categories,
            icon_path,
            github_repo,
            suggested_repo,
        })
    })
    .await
    .map_err(|e| format!("Metadata task failed: {}", e))?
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

    #[test]
    fn finds_squashfs_after_section_headers_64bit() {
        let mut h = [0u8; 64];
        h[..4].copy_from_slice(&[0x7f, b'E', b'L', b'F']);
        h[4] = 2;
        h[5] = 1;
        h[0x28..0x30].copy_from_slice(&1000u64.to_le_bytes());
        h[0x3A..0x3C].copy_from_slice(&64u16.to_le_bytes());
        h[0x3C..0x3E].copy_from_slice(&10u16.to_le_bytes());
        assert_eq!(squashfs_offset_from_header(&h), Some(1640));
        h[5] = 2; // big-endian: unsupported
        assert_eq!(squashfs_offset_from_header(&h), None);
    }

    #[test]
    fn resolves_symlinks_inside_the_image() {
        assert_eq!(
            resolve_link(Path::new("/.DirIcon"), Path::new("app.png")),
            PathBuf::from("/app.png")
        );
        assert_eq!(
            resolve_link(Path::new("/a/b/link"), Path::new("../c.png")),
            PathBuf::from("/a/c.png")
        );
        assert_eq!(
            resolve_link(Path::new("/x"), Path::new("/usr/share/i.png")),
            PathBuf::from("/usr/share/i.png")
        );
        // never escapes the root
        assert_eq!(normalize(Path::new("/../../etc")), PathBuf::from("/etc"));
    }

    #[test]
    fn sniffs_images_by_content() {
        assert_eq!(sniff_image_ext(&[0x89, b'P', b'N', b'G', 1, 2]), Some("png"));
        assert_eq!(sniff_image_ext(b"<?xml?><svg xmlns=\"\"/>"), Some("svg"));
        assert_eq!(sniff_image_ext(b"#!/bin/sh\nexit"), None);
    }

    #[test]
    fn parses_the_main_desktop_group_only() {
        let e = parse_desktop(
            "[Desktop Entry]\nName=Foo\nName[es]=Fú\nIcon=foo\nCategories=Network;WebBrowser;\nX-AppImage-Version=1.2\n[Desktop Action x]\nName=Other\n",
        );
        assert_eq!(e.name.as_deref(), Some("Foo"));
        assert_eq!(e.icon.as_deref(), Some("foo"));
        assert_eq!(e.version.as_deref(), Some("1.2"));
        assert_eq!(e.categories, vec!["Network", "WebBrowser"]);
    }
}
