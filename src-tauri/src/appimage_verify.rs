//! Supply-chain check for local AppImages. The file's SHA-256 is compared with
//! the digest GitHub publishes for the release assets of the repository the
//! AppImage names as its origin (the `.upd_info` ELF section). A match proves
//! the file is byte-for-byte what the author released; it does not vouch for
//! the author. Nothing is executed.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use crate::http;

const MAX_SECTION_BYTES: u64 = 1024 * 1024;
const RELEASES_TTL: Duration = Duration::from_secs(300);

// ---------------------------------------------------------------------------
// ELF section lookup (by name)
// ---------------------------------------------------------------------------

struct SectionEntry {
    name_offset: u32,
    offset: u64,
    size: u64,
}

fn parse_section_entries(class: u8, table: &[u8], entsize: usize) -> Vec<SectionEntry> {
    if entsize == 0 {
        return Vec::new();
    }
    table
        .chunks_exact(entsize)
        .filter_map(|e| match class {
            2 if e.len() >= 0x28 => Some(SectionEntry {
                name_offset: u32::from_le_bytes(e[0..4].try_into().ok()?),
                offset: u64::from_le_bytes(e[0x18..0x20].try_into().ok()?),
                size: u64::from_le_bytes(e[0x20..0x28].try_into().ok()?),
            }),
            1 if e.len() >= 0x18 => Some(SectionEntry {
                name_offset: u32::from_le_bytes(e[0..4].try_into().ok()?),
                offset: u32::from_le_bytes(e[0x10..0x14].try_into().ok()?) as u64,
                size: u32::from_le_bytes(e[0x14..0x18].try_into().ok()?) as u64,
            }),
            _ => None,
        })
        .collect()
}

fn read_range(file: &mut fs::File, offset: u64, size: u64) -> Option<Vec<u8>> {
    if size > MAX_SECTION_BYTES {
        return None;
    }
    file.seek(SeekFrom::Start(offset)).ok()?;
    let mut buf = vec![0u8; size as usize];
    file.read_exact(&mut buf).ok()?;
    Some(buf)
}

/// Contents of the named ELF section with trailing zero padding removed, or
/// `None` when the file has no such section or it is empty.
pub(crate) fn elf_section(path: &Path, wanted: &str) -> Option<Vec<u8>> {
    let mut file = fs::File::open(path).ok()?;
    let mut header = [0u8; 64];
    file.read_exact(&mut header).ok()?;
    if header[..4] != [0x7f, b'E', b'L', b'F'] || header[5] != 1 {
        return None;
    }
    let class = header[4];
    let (shoff, entsize, num, strndx) = match class {
        2 => (
            u64::from_le_bytes(header[0x28..0x30].try_into().ok()?),
            u16::from_le_bytes([header[0x3A], header[0x3B]]) as usize,
            u16::from_le_bytes([header[0x3C], header[0x3D]]) as usize,
            u16::from_le_bytes([header[0x3E], header[0x3F]]) as usize,
        ),
        1 => (
            u32::from_le_bytes(header[0x20..0x24].try_into().ok()?) as u64,
            u16::from_le_bytes([header[0x2E], header[0x2F]]) as usize,
            u16::from_le_bytes([header[0x30], header[0x31]]) as usize,
            u16::from_le_bytes([header[0x32], header[0x33]]) as usize,
        ),
        _ => return None,
    };
    let table = read_range(&mut file, shoff, (entsize as u64).checked_mul(num as u64)?)?;
    let entries = parse_section_entries(class, &table, entsize);
    let strtab = entries.get(strndx)?;
    let names = read_range(&mut file, strtab.offset, strtab.size)?;

    let target = entries.iter().find(|e| {
        names
            .get(e.name_offset as usize..)
            .and_then(|rest| rest.split(|b| *b == 0).next())
            == Some(wanted.as_bytes())
    })?;
    let mut data = read_range(&mut file, target.offset, target.size)?;
    while data.last() == Some(&0) {
        data.pop();
    }
    (!data.is_empty()).then_some(data)
}

// ---------------------------------------------------------------------------
// Origin (`.upd_info`)
// ---------------------------------------------------------------------------

#[derive(Debug, PartialEq, Clone, Serialize)]
pub struct GithubOrigin {
    pub owner: String,
    pub repo: String,
}

fn valid_slug(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 100
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

/// `gh-releases-zsync|owner|repo|tag|pattern` (or `gh-releases-direct`).
pub(crate) fn parse_update_info(raw: &str) -> Option<GithubOrigin> {
    let mut parts = raw.trim().split('|');
    let kind = parts.next()?;
    if kind != "gh-releases-zsync" && kind != "gh-releases-direct" {
        return None;
    }
    let owner = parts.next()?;
    let repo = parts.next()?;
    (valid_slug(owner) && valid_slug(repo)).then(|| GithubOrigin {
        owner: owner.to_string(),
        repo: repo.to_string(),
    })
}

/// A repository typed by the user: `owner/repo`, `github.com/owner/repo` or a
/// full URL (with optional `.git` or extra path segments).
pub(crate) fn parse_repo_input(raw: &str) -> Option<GithubOrigin> {
    let mut text = raw.trim();
    for prefix in ["https://", "http://"] {
        text = text.strip_prefix(prefix).unwrap_or(text);
    }
    text = text.strip_prefix("www.").unwrap_or(text);
    text = text.strip_prefix("github.com/").unwrap_or(text);
    let mut parts = text.split('/');
    let owner = parts.next()?;
    let repo = parts.next()?.trim_end_matches(".git");
    // GitHub user names are letters, digits and hyphens only; this also keeps
    // a host such as "gitlab.com" from being read as an owner.
    let owner_ok = valid_slug(owner) && owner.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    (owner_ok && valid_slug(repo)).then(|| GithubOrigin {
        owner: owner.to_string(),
        repo: repo.to_string(),
    })
}

/// Repository a project's AppStream metadata points at, as `owner/repo`.
/// `vcs-browser` links win over the homepage, then the bug tracker, then any
/// other GitHub link. It is only a suggestion: the file itself wrote it.
pub(crate) fn github_repo_from_text(text: &str) -> Option<String> {
    let mut best: Option<(u8, String)> = None;
    for (index, _) in text.match_indices("github.com/") {
        let tail = &text[index..];
        let end = tail
            .find(|c: char| c.is_whitespace() || matches!(c, '<' | '"' | '\'' | ')'))
            .unwrap_or(tail.len());
        let Some(origin) = parse_repo_input(&tail[..end]) else {
            continue;
        };
        let context = &text[index.saturating_sub(120)..index];
        let priority = if context.contains("vcs-browser") {
            0
        } else if context.contains("homepage") {
            1
        } else if context.contains("bugtracker") {
            2
        } else {
            3
        };
        if best.as_ref().is_none_or(|(p, _)| priority < *p) {
            best = Some((priority, format!("{}/{}", origin.owner, origin.repo)));
        }
    }
    best.map(|(_, repo)| repo)
}

/// First 64-hex-digit token in text typed or pasted by the user. Accepts a bare
/// hash, `sha256:<hash>` and the `<hash>  <file name>` lines of `.sha256` files.
pub(crate) fn extract_sha256(raw: &str) -> Option<String> {
    raw.split_whitespace().find_map(|token| {
        let token = token.trim_start_matches('*');
        let token = token.strip_prefix("sha256:").unwrap_or(token);
        (token.len() == 64 && token.chars().all(|c| c.is_ascii_hexdigit()))
            .then(|| token.to_ascii_lowercase())
    })
}

pub(crate) fn read_origin(path: &Path) -> Option<GithubOrigin> {
    let raw = elf_section(path, ".upd_info")?;
    parse_update_info(&String::from_utf8_lossy(&raw))
}

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

#[derive(Deserialize, Clone)]
struct ReleaseAsset {
    name: String,
    digest: Option<String>,
    /// RFC 3339 UTC, e.g. "2025-08-13T17:31:00Z".
    updated_at: Option<String>,
}

#[derive(Deserialize, Clone)]
struct Release {
    tag_name: String,
    assets: Vec<ReleaseAsset>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct AppImageVerification {
    /// "verified" | "unverifiable" | "mismatch"
    status: &'static str,
    /// Why nothing could be concluded: no_origin, not_found, no_digest,
    /// no_releases, repo_not_found, network, rate_limited, github_error,
    /// bad_response, file_unreadable or not_an_appimage.
    reason: Option<&'static str>,
    repo: Option<String>,
    tag: Option<String>,
    sha256: String,
}

#[derive(Debug, PartialEq)]
enum Outcome {
    Verified { tag: String },
    Mismatch { tag: String },
    /// The release has a file with this name but GitHub published no hash.
    NoDigest,
    NotFound,
}

fn digest_matches(digest: &Option<String>, sha256: &str) -> bool {
    digest
        .as_deref()
        .and_then(|d| d.strip_prefix("sha256:"))
        .is_some_and(|d| d.eq_ignore_ascii_case(sha256))
}

/// Seconds since the epoch for a "YYYY-MM-DDTHH:MM:SSZ" timestamp.
fn parse_utc_timestamp(s: &str) -> Option<u64> {
    let b = s.as_bytes();
    if b.len() < 19 || b[4] != b'-' || b[7] != b'-' || b[10] != b'T' {
        return None;
    }
    let num = |r: std::ops::Range<usize>| s.get(r)?.parse::<i64>().ok();
    let (y, m, d) = (num(0..4)?, num(5..7)?, num(8..10)?);
    let (hh, mm, ss) = (num(11..13)?, num(14..16)?, num(17..19)?);
    // days from civil (Howard Hinnant's algorithm)
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    u64::try_from(days * 86400 + hh * 3600 + mm * 60 + ss).ok()
}

/// Looks for the file's hash among the releases' asset digests. An asset with
/// the same name but a different digest is a mismatch, but only when that asset
/// had not been replaced since the file reached this computer (`file_modified`):
/// projects that republish under a rolling tag (e.g. "continuous") would
/// otherwise flag every older, legitimate download. Anything else (renamed
/// file, release too old, no digest published) concludes nothing.
fn evaluate(
    sha256: &str,
    file_name: &str,
    file_modified: u64,
    releases: &[Release],
) -> Outcome {
    // Releases that publish an asset with this exact name (and a digest).
    let mut same_name: Vec<(&Release, &ReleaseAsset)> = Vec::new();
    let mut named_without_digest = false;
    for release in releases {
        for asset in &release.assets {
            if digest_matches(&asset.digest, sha256) {
                return Outcome::Verified {
                    tag: release.tag_name.clone(),
                };
            }
            if asset.name == file_name {
                if asset.digest.is_some() {
                    same_name.push((release, asset));
                } else {
                    named_without_digest = true;
                }
            }
        }
    }
    // The name only points at "the" published file when a single release has
    // it. Projects that reuse one name for every version cannot be told apart
    // from a legitimate older download.
    if let [(release, asset)] = same_name[..] {
        let published_before_file = asset
            .updated_at
            .as_deref()
            .and_then(parse_utc_timestamp)
            .is_some_and(|t| t <= file_modified);
        if published_before_file {
            return Outcome::Mismatch {
                tag: release.tag_name.clone(),
            };
        }
    }
    if named_without_digest && same_name.is_empty() {
        Outcome::NoDigest
    } else {
        Outcome::NotFound
    }
}

fn hash_file(path: &Path) -> Result<String, String> {
    let mut file = fs::File::open(path).map_err(|e| format!("Cannot read file: {}", e))?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1024 * 1024];
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("Cannot read file: {}", e))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

static RELEASES_CACHE: LazyLock<Mutex<HashMap<String, (Instant, Vec<Release>)>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

async fn fetch_releases(origin: &GithubOrigin) -> Result<Vec<Release>, &'static str> {
    let key = format!("{}/{}", origin.owner, origin.repo);
    if let Some((at, releases)) = RELEASES_CACHE.lock().ok().and_then(|c| c.get(&key).cloned()) {
        if at.elapsed() < RELEASES_TTL {
            return Ok(releases);
        }
    }
    let url = format!(
        "https://api.github.com/repos/{}/{}/releases?per_page=100",
        origin.owner, origin.repo
    );
    let response = http::github_client()
        .get(url)
        .header("Accept", "application/vnd.github+json")
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .map_err(|_| "network")?;
    let status = response.status();
    let out_of_quota = response
        .headers()
        .get("x-ratelimit-remaining")
        .and_then(|v| v.to_str().ok())
        == Some("0");
    if status == 429 || (status == 403 && out_of_quota) {
        return Err("rate_limited");
    }
    if status == 404 || status == 410 || status == 451 {
        return Err("repo_not_found");
    }
    if !status.is_success() {
        return Err("github_error");
    }
    let body = response.text().await.map_err(|_| "network")?;
    let releases: Vec<Release> = serde_json::from_str(&body).map_err(|_| "bad_response")?;
    if let Ok(mut cache) = RELEASES_CACHE.lock() {
        cache.insert(key, (Instant::now(), releases.clone()));
    }
    Ok(releases)
}

/// Verifies a local AppImage against its GitHub origin. Every failure comes
/// back as an `unverifiable` result with a reason, so the UI can explain it.
#[tauri::command]
pub async fn verify_appimage(
    path: String,
    repo: Option<String>,
) -> Result<AppImageVerification, String> {
    let file = std::path::PathBuf::from(&path);
    let unverifiable = |reason: &'static str, repo_name: Option<String>, sha256: String| {
        AppImageVerification {
            status: "unverifiable",
            reason: Some(reason),
            repo: repo_name,
            tag: None,
            sha256,
        }
    };

    let hashed = {
        let file = file.clone();
        tokio::task::spawn_blocking(move || {
            if !file.is_file() {
                return Err("file_unreadable");
            }
            if !crate::appimage::has_appimage_magic(&file) {
                return Err("not_an_appimage");
            }
            let modified = fs::metadata(&file)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_secs());
            let sha256 = hash_file(&file).map_err(|_| "file_unreadable")?;
            Ok((sha256, read_origin(&file), modified))
        })
        .await
        .map_err(|e| format!("Verification task failed: {}", e))?
    };
    let (sha256, origin, modified) = match hashed {
        Ok(values) => values,
        Err(reason) => return Ok(unverifiable(reason, None, String::new())),
    };
    let file_name = file
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();

    // A repository chosen by the user takes the place of the one the file
    // declares (which may be missing).
    let origin = match repo.as_deref() {
        Some(typed) => match parse_repo_input(typed) {
            Some(parsed) => Some(parsed),
            None => return Ok(unverifiable("invalid_repo", None, sha256)),
        },
        None => origin,
    };
    let Some(origin) = origin else {
        return Ok(unverifiable("no_origin", None, sha256));
    };
    let repo = format!("{}/{}", origin.owner, origin.repo);
    let releases = match fetch_releases(&origin).await {
        Ok(r) => r,
        Err(reason) => return Ok(unverifiable(reason, Some(repo), sha256)),
    };
    if releases.is_empty() {
        return Ok(unverifiable("no_releases", Some(repo), sha256));
    }

    Ok(match evaluate(&sha256, &file_name, modified, &releases) {
        Outcome::Verified { tag } => AppImageVerification {
            status: "verified",
            reason: None,
            repo: Some(repo),
            tag: Some(tag),
            sha256,
        },
        Outcome::Mismatch { tag } => AppImageVerification {
            status: "mismatch",
            reason: None,
            repo: Some(repo),
            tag: Some(tag),
            sha256,
        },
        Outcome::NoDigest => unverifiable("no_digest", Some(repo), sha256),
        Outcome::NotFound => unverifiable("not_found", Some(repo), sha256),
    })
}

/// Compares the file with a SHA-256 the user obtained from a source they trust
/// (the project's site, a `.sha256` file). Needs no network.
#[tauri::command]
pub async fn compare_appimage_hash(
    path: String,
    expected: String,
) -> Result<AppImageVerification, String> {
    let Some(expected) = extract_sha256(&expected) else {
        return Err("invalid_hash".to_string());
    };
    let file = std::path::PathBuf::from(&path);
    let hashed = tokio::task::spawn_blocking(move || {
        if !crate::appimage::has_appimage_magic(&file) {
            return Err("not_an_appimage");
        }
        hash_file(&file).map_err(|_| "file_unreadable")
    })
    .await
    .map_err(|e| format!("Verification task failed: {}", e))?;
    Ok(match hashed {
        Ok(sha256) => AppImageVerification {
            status: if sha256 == expected { "verified" } else { "mismatch" },
            reason: None,
            repo: None,
            tag: None,
            sha256,
        },
        Err(reason) => AppImageVerification {
            status: "unverifiable",
            reason: Some(reason),
            repo: None,
            tag: None,
            sha256: String::new(),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // 2025-01-01T00:00:00Z
    const T0: u64 = 1_735_689_600;

    fn release(tag: &str, assets: &[(&str, Option<&str>)]) -> Release {
        Release {
            tag_name: tag.into(),
            assets: assets
                .iter()
                .map(|(n, d)| ReleaseAsset {
                    name: n.to_string(),
                    digest: d.map(|d| format!("sha256:{d}")),
                    updated_at: Some("2025-01-01T00:00:00Z".into()),
                })
                .collect(),
        }
    }

    #[test]
    fn parses_utc_timestamps() {
        assert_eq!(parse_utc_timestamp("2025-01-01T00:00:00Z"), Some(T0));
        assert_eq!(parse_utc_timestamp("1970-01-01T00:00:01Z"), Some(1));
        assert_eq!(parse_utc_timestamp("nope"), None);
    }

    #[test]
    fn parses_github_update_info() {
        let o = parse_update_info("gh-releases-zsync|benjamimgois|goverlay|latest-all|*x86_64.AppImage.zsync")
            .unwrap();
        assert_eq!((o.owner.as_str(), o.repo.as_str()), ("benjamimgois", "goverlay"));
        assert!(parse_update_info("zsync|https://example.com/a.zsync").is_none());
        assert!(parse_update_info("gh-releases-zsync|../x|repo|t|p").is_none());
        assert!(parse_update_info("").is_none());
    }

    #[test]
    fn parses_repositories_typed_by_the_user() {
        for input in [
            "cemu-project/Cemu",
            "github.com/cemu-project/Cemu",
            "https://github.com/cemu-project/Cemu",
            "https://github.com/cemu-project/Cemu.git",
            "https://github.com/cemu-project/Cemu/releases/tag/v2.6",
            "  cemu-project/Cemu  ",
        ] {
            let o = parse_repo_input(input).unwrap_or_else(|| panic!("{input}"));
            assert_eq!((o.owner.as_str(), o.repo.as_str()), ("cemu-project", "Cemu"));
        }
        for input in [
            "",
            "Cemu",
            "a/b c",
            "../x/y",
            "https://gitlab.com/a/b",
            "https://example.com/a/b",
        ] {
            assert!(parse_repo_input(input).is_none(), "{input}");
        }
    }

    #[test]
    fn suggests_the_repository_from_appstream() {
        let xml = r#"<component>
            <url type="homepage">https://cemu.info</url>
            <url type="bugtracker">https://github.com/cemu-project/Cemu/issues</url>
            <url type="vcs-browser">https://github.com/cemu-project/Cemu</url>
        </component>"#;
        assert_eq!(github_repo_from_text(xml).as_deref(), Some("cemu-project/Cemu"));
        // the homepage beats a random link
        let xml = r#"<description>fork of github.com/other/thing</description>
            <url type="homepage">https://github.com/me/app</url>"#;
        assert_eq!(github_repo_from_text(xml).as_deref(), Some("me/app"));
        assert_eq!(github_repo_from_text("<url>https://example.com</url>"), None);
    }

    #[test]
    fn extracts_a_sha256_from_pasted_text() {
        let h = "0c20c4aeb800bb13d9bab9474ef45a6f8fcde6402cad9b32ac2a1bbd03186313";
        assert_eq!(extract_sha256(h).as_deref(), Some(h));
        assert_eq!(extract_sha256(&format!("sha256:{}", h.to_uppercase())).as_deref(), Some(h));
        assert_eq!(extract_sha256(&format!("{h}  Cemu-2.6-x86_64.AppImage")).as_deref(), Some(h));
        assert_eq!(extract_sha256(&format!("{h} *Cemu.AppImage\n")).as_deref(), Some(h));
        assert_eq!(extract_sha256("not a hash"), None);
        assert_eq!(extract_sha256(&h[..63]), None);
    }

    #[test]
    fn matching_digest_in_any_release_is_verified() {
        let releases = [
            release("v2", &[("A-2.AppImage", Some("bbb"))]),
            release("v1", &[("A-1.AppImage", Some("AAA"))]),
        ];
        assert_eq!(
            evaluate("aaa", "A-1.AppImage", T0, &releases),
            Outcome::Verified { tag: "v1".into() }
        );
    }

    #[test]
    fn same_name_with_other_digest_is_a_mismatch() {
        let releases = [release("v1", &[("A-1.AppImage", Some("bbb"))])];
        // file reached the computer after the asset was published
        assert_eq!(
            evaluate("aaa", "A-1.AppImage", T0 + 60, &releases),
            Outcome::Mismatch { tag: "v1".into() }
        );
    }

    #[test]
    fn a_republished_asset_does_not_flag_an_older_download() {
        // rolling tag: the asset was replaced after the user downloaded it
        let releases = [release("continuous", &[("A.AppImage", Some("bbb"))])];
        assert_eq!(
            evaluate("aaa", "A.AppImage", T0 - 86_400, &releases),
            Outcome::NotFound
        );
    }

    #[test]
    fn a_name_reused_by_every_release_never_counts_as_a_mismatch() {
        let releases = [
            release("v2", &[("App.AppImage", Some("bbb"))]),
            release("v1", &[("App.AppImage", Some("ccc"))]),
        ];
        assert_eq!(evaluate("aaa", "App.AppImage", T0 + 60, &releases), Outcome::NotFound);
    }

    #[test]
    fn nothing_can_be_concluded_without_a_name_or_digest_match() {
        // renamed file
        let releases = [release("v1", &[("A-1.AppImage", Some("bbb"))])];
        assert_eq!(evaluate("aaa", "Renamed.AppImage", T0, &releases), Outcome::NotFound);
        // asset published without a digest (old release)
        let old = [release("v0", &[("A-0.AppImage", None)])];
        assert_eq!(evaluate("aaa", "A-0.AppImage", T0, &old), Outcome::NoDigest);
    }
}
