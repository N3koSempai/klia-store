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
    /// Why it is not verified: no_origin, not_found, network, rate_limited.
    reason: Option<&'static str>,
    repo: Option<String>,
    tag: Option<String>,
    sha256: String,
}

#[derive(Debug, PartialEq)]
enum Outcome {
    Verified { tag: String },
    Mismatch { tag: String },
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
    for release in releases {
        for asset in &release.assets {
            if digest_matches(&asset.digest, sha256) {
                return Outcome::Verified {
                    tag: release.tag_name.clone(),
                };
            }
            if asset.name == file_name && asset.digest.is_some() {
                same_name.push((release, asset));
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
    Outcome::NotFound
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
    if status == 403 || status == 429 {
        return Err("rate_limited");
    }
    if !status.is_success() {
        return Err("not_found");
    }
    let body = response.text().await.map_err(|_| "network")?;
    let releases: Vec<Release> = serde_json::from_str(&body).map_err(|_| "network")?;
    if let Ok(mut cache) = RELEASES_CACHE.lock() {
        cache.insert(key, (Instant::now(), releases.clone()));
    }
    Ok(releases)
}

/// Verifies a local AppImage against its GitHub origin.
#[tauri::command]
pub async fn verify_appimage(path: String) -> Result<AppImageVerification, String> {
    let file = std::path::PathBuf::from(&path);
    let hashed = {
        let file = file.clone();
        tokio::task::spawn_blocking(move || {
            if !crate::appimage::has_appimage_magic(&file) {
                return Err("not_an_appimage".to_string());
            }
            let modified = fs::metadata(&file)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_secs());
            Ok((hash_file(&file)?, read_origin(&file), modified))
        })
        .await
        .map_err(|e| format!("Verification task failed: {}", e))??
    };
    let (sha256, origin, modified) = hashed;
    let file_name = file
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();

    let unverifiable = |reason, repo: Option<String>| AppImageVerification {
        status: "unverifiable",
        reason: Some(reason),
        repo,
        tag: None,
        sha256: sha256.clone(),
    };

    let Some(origin) = origin else {
        return Ok(unverifiable("no_origin", None));
    };
    let repo = format!("{}/{}", origin.owner, origin.repo);
    let releases = match fetch_releases(&origin).await {
        Ok(r) => r,
        Err(reason) => return Ok(unverifiable(reason, Some(repo))),
    };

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
        Outcome::NotFound => unverifiable("not_found", Some(repo)),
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
        assert_eq!(evaluate("aaa", "A-0.AppImage", T0, &old), Outcome::NotFound);
    }
}
