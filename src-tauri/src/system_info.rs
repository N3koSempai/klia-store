//! Detects which distribution family the host belongs to, to decide whether
//! the .deb features make sense on it.

use serde::Serialize;
use std::fs;

#[derive(Serialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum SystemFamily {
    /// Debian, Ubuntu or a derivative.
    Debian,
    /// A recognized distribution that does not use .deb packages.
    Unsupported,
    /// No readable os-release, or one that names nothing we recognize.
    Unknown,
}

#[derive(Serialize)]
pub struct SystemInfo {
    family: SystemFamily,
    name: Option<String>,
}

/// `ID`/`ID_LIKE` values of distributions known not to be Debian-based.
const NON_DEB_IDS: &[&str] = &[
    "alpine",
    "arch",
    "centos",
    "clear-linux-os",
    "fedora",
    "gentoo",
    "guix",
    "mageia",
    "nixos",
    "openmandriva",
    "opensuse",
    "rhel",
    "slackware",
    "solus",
    "suse",
    "void",
];

/// Value of an os-release key, without the optional quotes.
fn os_release_value<'a>(content: &'a str, key: &str) -> Option<&'a str> {
    content
        .lines()
        .find_map(|line| line.trim().strip_prefix(key)?.strip_prefix('='))
        .map(|value| value.trim_matches(|c| c == '"' || c == '\''))
        .filter(|value| !value.is_empty())
}

fn classify(content: &str) -> SystemFamily {
    let ids: Vec<&str> = ["ID", "ID_LIKE"]
        .iter()
        .filter_map(|key| os_release_value(content, key))
        .flat_map(str::split_whitespace)
        .collect();

    if ids.iter().any(|id| *id == "debian" || *id == "ubuntu") {
        SystemFamily::Debian
    } else if ids
        .iter()
        // openSUSE editions use IDs such as "opensuse-tumbleweed".
        .any(|id| NON_DEB_IDS.contains(id) || id.starts_with("opensuse-"))
    {
        SystemFamily::Unsupported
    } else {
        SystemFamily::Unknown
    }
}

#[tauri::command]
pub fn get_system_info() -> SystemInfo {
    // Inside the sandbox, /etc/os-release describes the runtime, not the host.
    let paths: &[&str] = if crate::is_running_in_flatpak() {
        &["/run/host/os-release", "/run/host/etc/os-release"]
    } else {
        &["/etc/os-release", "/usr/lib/os-release"]
    };

    match paths.iter().find_map(|path| fs::read_to_string(path).ok()) {
        Some(content) => SystemInfo {
            family: classify(&content),
            name: os_release_value(&content, "PRETTY_NAME")
                .or_else(|| os_release_value(&content, "NAME"))
                .map(str::to_string),
        },
        None => SystemInfo {
            family: SystemFamily::Unknown,
            name: None,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_debian_family() {
        for content in [
            "ID=debian",
            "ID=ubuntu\nID_LIKE=debian",
            "ID=elementary\nID_LIKE=\"ubuntu debian\"",
            "ID=raspbian\nID_LIKE=debian",
        ] {
            assert_eq!(classify(content), SystemFamily::Debian, "{content}");
        }
    }

    #[test]
    fn recognizes_non_deb_distributions() {
        for content in [
            "ID=gentoo",
            "ID=fedora",
            "ID=manjaro\nID_LIKE=arch",
            "ID=\"opensuse-tumbleweed\"\nID_LIKE=\"opensuse suse\"",
        ] {
            assert_eq!(classify(content), SystemFamily::Unsupported, "{content}");
        }
    }

    #[test]
    fn anything_else_is_unknown() {
        assert_eq!(classify(""), SystemFamily::Unknown);
        assert_eq!(classify("ID=homebrewlinux"), SystemFamily::Unknown);
        assert_eq!(classify("VERSION_ID=debian"), SystemFamily::Unknown);
    }
}
