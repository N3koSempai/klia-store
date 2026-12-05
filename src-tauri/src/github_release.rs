//! Which GitHub release of an app to show, install and offer as an update.
//!
//! `/releases/latest` leaves pre-releases out, so an app whose newest version is one would be
//! installed (and "updated") to an older stable release. Here the highest published version
//! wins, and whether it is a pre-release is reported as GitHub says.

use crate::http;
use serde::Serialize;
use serde_json::Value;

#[derive(Serialize, Debug, PartialEq)]
pub struct ReleaseInfo {
    /// Tag without its leading "v".
    pub version: String,
    pub prerelease: bool,
}

pub struct Release {
    pub info: ReleaseInfo,
    /// Release description (markdown), if it has one.
    pub changelog: Option<String>,
    assets: Vec<(String, String)>,
}

impl Release {
    /// Download address of the bundle for `arch`: one that names it or, failing that, one that
    /// names no architecture at all. Never one built for another.
    pub fn flatpak_for(&self, arch: &str) -> Option<&str> {
        const ARCHES: [&str; 4] = ["x86_64", "aarch64", "i386", "armv7"];
        let bundles = || {
            self.assets
                .iter()
                .filter(|(name, _)| name.ends_with(".flatpak"))
        };
        bundles()
            .find(|(name, _)| name.contains(arch))
            .or_else(|| bundles().find(|(name, _)| !ARCHES.iter().any(|a| name.contains(a))))
            .map(|(_, url)| url.as_str())
    }
}

/// Orders "1.10.0" after "1.9.0", and "2.0.0" after "2.0.0-rc1".
fn version_key(version: &str) -> (Vec<u64>, bool, String) {
    let (core, suffix) = version.split_once('-').unwrap_or((version, ""));
    let numbers = core.split('.').map(|n| n.parse().unwrap_or(0)).collect();
    (numbers, suffix.is_empty(), suffix.to_string())
}

/// The highest published release in the answer of `/repos/{repo}/releases`.
fn newest(releases: &Value) -> Option<Release> {
    releases
        .as_array()?
        .iter()
        .filter(|r| r["draft"].as_bool() != Some(true))
        .filter_map(|r| {
            let version = r["tag_name"].as_str()?.trim_start_matches('v').to_string();
            if version.is_empty() {
                return None;
            }
            let assets = r["assets"]
                .as_array()
                .map(|assets| {
                    assets
                        .iter()
                        .filter_map(|a| {
                            Some((
                                a["name"].as_str()?.to_string(),
                                a["browser_download_url"].as_str()?.to_string(),
                            ))
                        })
                        .collect()
                })
                .unwrap_or_default();
            Some(Release {
                info: ReleaseInfo {
                    version,
                    prerelease: r["prerelease"].as_bool() == Some(true),
                },
                changelog: r["body"]
                    .as_str()
                    .map(str::trim)
                    .filter(|b| !b.is_empty())
                    .map(String::from),
                assets,
            })
        })
        .max_by_key(|r| version_key(&r.info.version))
}

pub async fn fetch_newest(repo: &str) -> Result<Release, String> {
    let url = format!("https://api.github.com/repos/{}/releases?per_page=30", repo);
    let response = http::github_client()
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Failed to fetch release info: {}", e))?;
    // A rate limit or a missing repository answers with an error object.
    if !response.status().is_success() {
        return Err(format!("HTTP {}: {}", response.status(), url));
    }
    let text = response
        .text()
        .await
        .map_err(|e| format!("Failed to read release response: {}", e))?;
    let releases: Value =
        serde_json::from_str(&text).map_err(|e| format!("Failed to parse release JSON: {}", e))?;
    newest(&releases).ok_or_else(|| format!("No published release in {}", repo))
}

#[tauri::command]
pub async fn get_latest_github_release(github_repo: String) -> Result<ReleaseInfo, String> {
    fetch_newest(&github_repo).await.map(|r| r.info)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn release(tag: &str, prerelease: bool, assets: &[&str]) -> Value {
        let assets: Vec<Value> = assets
            .iter()
            .map(|name| json!({"name": name, "browser_download_url": format!("https://x/{name}")}))
            .collect();
        json!({"tag_name": tag, "prerelease": prerelease, "draft": false, "assets": assets})
    }

    #[test]
    fn the_highest_version_wins_prerelease_or_not() {
        let list = json!([
            release("v1.9.0", false, &[]),
            release("v1.10.0", true, &[]),
            {"tag_name": "v3.0.0", "draft": true},
        ]);
        let found = newest(&list).unwrap().info;
        assert_eq!(
            found,
            ReleaseInfo {
                version: "1.10.0".into(),
                prerelease: true
            }
        );
        let list = json!([
            release("v2.0.0-rc1", true, &[]),
            release("v2.0.0", false, &[])
        ]);
        assert_eq!(newest(&list).unwrap().info.version, "2.0.0");
        assert!(newest(&json!({"message": "Not Found"})).is_none());
    }

    #[test]
    fn the_bundle_matches_the_architecture() {
        let list = json!([release(
            "v1.0.0",
            false,
            &["App-1.0.0-aarch64.flatpak", "App-1.0.0-x86_64.flatpak"]
        )]);
        let found = newest(&list).unwrap();
        assert_eq!(
            found.flatpak_for("x86_64"),
            Some("https://x/App-1.0.0-x86_64.flatpak")
        );
        assert_eq!(
            found.flatpak_for("aarch64"),
            Some("https://x/App-1.0.0-aarch64.flatpak")
        );
        let plain = newest(&json!([release("v1", false, &["a.tar.gz", "App.flatpak"])])).unwrap();
        assert_eq!(plain.flatpak_for("x86_64"), Some("https://x/App.flatpak"));
        let other = newest(&json!([release("v1", false, &["App-aarch64.flatpak"])])).unwrap();
        assert_eq!(other.flatpak_for("x86_64"), None);
    }
}
