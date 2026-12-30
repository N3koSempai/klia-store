//! Windows apps run with the Wine installed on the host.
//!
//! Everything goes through `flatpak-spawn --host` (the permission already used
//! by AppImages): the sandbox cannot see the user's Wine prefixes, so they are
//! created, read and changed on the host. Values are always handed to the host
//! shell as positional arguments, never interpolated into a script.

use crate::appimage_install::{host_command, host_home, host_sh, valid_host_path, HostPaths};
use crate::http;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tauri::Manager;

/// Dedicated prefixes live here, relative to the host's home. Outside the app's
/// own data so that removing Klia Store does not take the user's apps with it.
const PREFIXES_DIR: &str = ".local/share/klia-store/wine-prefixes";

/// Stops Wine from adding its own entries to the desktop menu.
const NO_MENU_BUILDER: &str = "WINEDLLOVERRIDES=winemenubuilder.exe=d";

const DXVK_REPO: &str = "doitsujin/dxvk";
const DXVK_DLLS: [&str; 5] = ["d3d8", "d3d9", "d3d10core", "d3d11", "dxgi"];

// Pinned release: this script is downloaded and then run.
const WINETRICKS_URL: &str =
    "https://raw.githubusercontent.com/Winetricks/winetricks/20260125/src/winetricks";
const WINETRICKS_SHA256: &str = "431f82fc74000e6c864409f1d8fb495d696c03928808e3e8acffc45179312a7b";

/// The only winetricks verbs the app can ask for.
const COMPONENTS: [&str; 3] = ["vcrun2022", "corefonts", "dotnet48"];

/// Runs a command keeping its output in a host file. Wine leaves background
/// processes (wineserver) holding the pipes, which would keep us waiting for
/// them; with a file we only wait for the command itself.
const LOGGED: &str = "log=$(mktemp) || exit 1; \
    \"$@\" >\"$log\" 2>&1; code=$?; \
    [ \"$code\" = 0 ] || tail -n 15 \"$log\" >&2; \
    rm -f \"$log\"; exit \"$code\"";

async fn blocking<T, F>(task: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tokio::task::spawn_blocking(task)
        .await
        .map_err(|e| format!("Task failed: {e}"))?
}

fn run_logged(args: &[&str]) -> Result<(), String> {
    host_sh(LOGGED, args).map(|_| ())
}

fn prefix_env(prefix: &str) -> String {
    format!("WINEPREFIX={prefix}")
}

// ---------------------------------------------------------------------------
// Host information
// ---------------------------------------------------------------------------

#[derive(Serialize, Debug, Default, PartialEq)]
pub struct WinePrefix {
    path: String,
    /// "win32" or "win64".
    arch: String,
}

#[derive(Serialize, Debug, Default, PartialEq)]
pub struct WineHost {
    /// `wine --version`, or None when Wine is not installed.
    version: Option<String>,
    /// The host's Wine can create 32-bit prefixes.
    win32: bool,
    vulkan: bool,
    winetricks: bool,
    cabextract: bool,
    /// Prefixes that already exist and can be reused.
    prefixes: Vec<WinePrefix>,
}

const HOST_INFO: &str = r##"
command -v wine >/dev/null 2>&1 && printf 'version\t%s\n' "$(wine --version 2>/dev/null)"
for d in /usr/lib/i386-linux-gnu/wine/i386-unix /usr/lib/wine/i386-unix /usr/lib32/wine/i386-unix; do
  [ -d "$d" ] && { printf 'win32\t1\n'; break; }
done
for f in /usr/share/vulkan/icd.d/*.json /etc/vulkan/icd.d/*.json; do
  [ -e "$f" ] && { printf 'vulkan\t1\n'; break; }
done
command -v winetricks >/dev/null 2>&1 && printf 'winetricks\t1\n'
command -v cabextract >/dev/null 2>&1 && printf 'cabextract\t1\n'
for p in "$HOME/.wine" "$HOME/$1"/*; do
  [ -f "$p/system.reg" ] || continue
  arch=$(grep -m1 '^#arch=' "$p/system.reg" | cut -d= -f2)
  printf 'prefix\t%s\t%s\n' "${arch:-win64}" "$p"
done
"##;

fn parse_host_info(output: &str) -> WineHost {
    let mut info = WineHost::default();
    for line in output.lines() {
        let mut fields = line.splitn(3, '\t');
        match (fields.next(), fields.next(), fields.next()) {
            (Some("version"), Some(v), _) => info.version = Some(v.trim().to_string()),
            (Some("win32"), ..) => info.win32 = true,
            (Some("vulkan"), ..) => info.vulkan = true,
            (Some("winetricks"), ..) => info.winetricks = true,
            (Some("cabextract"), ..) => info.cabextract = true,
            (Some("prefix"), Some(arch), Some(path)) => info.prefixes.push(WinePrefix {
                path: path.to_string(),
                arch: arch.trim().to_string(),
            }),
            _ => {}
        }
    }
    info
}

#[tauri::command]
pub async fn wine_host_info() -> Result<WineHost, String> {
    blocking(|| host_sh(HOST_INFO, &[PREFIXES_DIR]).map(|out| parse_host_info(&out))).await
}

// ---------------------------------------------------------------------------
// The dropped file
// ---------------------------------------------------------------------------

#[derive(Serialize, Debug)]
pub struct WineFile {
    /// Path as the host sees it.
    path: String,
    file_name: String,
    /// "exe", "msi" or "lnk".
    kind: String,
    /// It looks like a setup program rather than the app itself.
    installer: bool,
}

fn file_kind(path: &str) -> Option<&'static str> {
    let ext = Path::new(path).extension()?.to_str()?.to_ascii_lowercase();
    match ext.as_str() {
        "exe" => Some("exe"),
        "msi" => Some("msi"),
        "lnk" => Some("lnk"),
        _ => None,
    }
}

fn name_looks_like_installer(file_name: &str) -> bool {
    let lower = file_name.to_ascii_lowercase();
    ["setup", "install"].iter().any(|w| lower.contains(w))
}

#[tauri::command]
pub async fn wine_inspect_file(path: String) -> Result<WineFile, String> {
    blocking(move || {
        let kind = file_kind(&path).ok_or("unsupported_file")?;
        let host = HostPaths::new().resolve(&path)?;
        if !valid_host_path(&host) {
            return Err("path_unresolved".to_string());
        }
        host_sh("test -f \"$1\"", &[&host]).map_err(|_| "file_missing".to_string())?;
        let file_name = Path::new(&host)
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .ok_or("unsupported_file")?;
        // Common installer builders leave their name near the start of the file.
        let installer = kind == "msi"
            || (kind == "exe"
                && (name_looks_like_installer(&file_name)
                    || host_sh(
                        "head -c 2000000 -- \"$1\" | grep -qaE 'Nullsoft|Inno Setup|InstallShield'",
                        &[&host],
                    )
                    .is_ok()));
        Ok(WineFile {
            path: host,
            file_name,
            kind: kind.to_string(),
            installer,
        })
    })
    .await
}

// ---------------------------------------------------------------------------
// Prefixes
// ---------------------------------------------------------------------------

fn valid_prefix_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn check_prefix(prefix: &str) -> Result<(), String> {
    if !valid_host_path(prefix) {
        return Err("prefix_missing".to_string());
    }
    host_sh("test -f \"$1/system.reg\"", &[prefix])
        .map(|_| ())
        .map_err(|_| "prefix_missing".to_string())
}

/// Creates a dedicated prefix and returns its path.
#[tauri::command]
pub async fn wine_create_prefix(id: String, arch: String) -> Result<String, String> {
    blocking(move || {
        if !valid_prefix_id(&id) || !matches!(arch.as_str(), "win32" | "win64") {
            return Err("invalid_prefix".to_string());
        }
        let prefix = format!("{}/{PREFIXES_DIR}/{id}", host_home()?);
        // Never reuse (and later delete) a directory that was already there.
        host_sh(
            "[ ! -e \"$1\" ] && mkdir -p \"$(dirname \"$1\")\"",
            &[&prefix],
        )
        .map_err(|_| "invalid_prefix".to_string())?;
        let env = prefix_env(&prefix);
        let arch = format!("WINEARCH={arch}");
        if let Err(error) = run_logged(&["env", &env, &arch, NO_MENU_BUILDER, "wineboot", "-u"]) {
            let _ = remove_prefix_dir(&prefix);
            return Err(error);
        }
        // Registry is written when the wineserver exits.
        let _ = run_logged(&["env", &env, "wineserver", "-w"]);
        check_prefix(&prefix)?;
        Ok(prefix)
    })
    .await
}

/// Only direct children of our own prefixes directory may be deleted.
fn is_own_prefix(prefix: &str, home: &str) -> bool {
    prefix
        .strip_prefix(&format!("{home}/{PREFIXES_DIR}/"))
        .is_some_and(valid_prefix_id)
}

fn remove_prefix_dir(prefix: &str) -> Result<(), String> {
    if !is_own_prefix(prefix, &host_home()?) {
        return Err("invalid_prefix".to_string());
    }
    let env = prefix_env(prefix);
    // Fails when nothing is running, which is fine.
    let _ = run_logged(&["env", &env, "wineserver", "-k"]);
    host_sh("rm -rf -- \"$1\"", &[prefix])
        .map(|_| ())
        .map_err(|_| "write_failed".to_string())
}

#[tauri::command]
pub async fn wine_delete_prefix(prefix: String) -> Result<(), String> {
    blocking(move || remove_prefix_dir(&prefix)).await
}

/// Programs and shortcuts inside a prefix, Wine's own folder left out. Taken
/// before and after an installer to see what it added.
#[tauri::command]
pub async fn wine_scan_prefix(prefix: String) -> Result<Vec<String>, String> {
    blocking(move || {
        check_prefix(&prefix)?;
        let out = host_sh(
            "find \"$1/drive_c\" -path \"$1/drive_c/windows\" -prune -o -type f \
             \\( -iname '*.lnk' -o -iname '*.exe' \\) -print 2>/dev/null | head -n 4000",
            &[&prefix],
        )?;
        Ok(out.lines().map(str::to_string).collect())
    })
    .await
}

/// Runs a setup program inside the prefix and waits for it to close.
#[tauri::command]
pub async fn wine_run_installer(path: String, prefix: String) -> Result<(), String> {
    blocking(move || {
        check_prefix(&prefix)?;
        if !valid_host_path(&path) || file_kind(&path).is_none() {
            return Err("unsupported_file".to_string());
        }
        let env = prefix_env(&prefix);
        // Installers return non-zero for harmless things (reboot requested), so
        // the result is judged by what appears in the prefix.
        if let Err(error) = run_logged(&[
            "env",
            &env,
            NO_MENU_BUILDER,
            "wine",
            "start",
            "/wait",
            "/unix",
            &path,
        ]) {
            eprintln!("Wine installer exited with an error: {error}");
        }
        Ok(())
    })
    .await
}

// ---------------------------------------------------------------------------
// Launch
// ---------------------------------------------------------------------------

#[derive(Deserialize, Debug)]
pub struct EnvVar {
    key: String,
    value: String,
}

fn valid_env_key(key: &str) -> bool {
    !key.is_empty()
        && !key.starts_with(|c: char| c.is_ascii_digit())
        && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
        // The prefix is chosen in its own field.
        && key != "WINEPREFIX"
}

/// Arguments for the host shell: working directory followed by the `env` call.
fn launch_args(
    path: &str,
    prefix: &str,
    args: &[String],
    env: &[EnvVar],
) -> Result<Vec<String>, String> {
    if env.iter().any(|v| !valid_env_key(&v.key)) {
        return Err("invalid_env".to_string());
    }
    let kind = file_kind(path).ok_or("unsupported_file")?;
    let dir = Path::new(path)
        .parent()
        .and_then(Path::to_str)
        .ok_or("unsupported_file")?;
    let mut full = vec![dir.to_string(), prefix_env(prefix)];
    full.extend(env.iter().map(|v| format!("{}={}", v.key, v.value)));
    full.push("wine".to_string());
    match kind {
        "lnk" => full.extend(["start".to_string(), "/unix".to_string()]),
        "msi" => full.extend(["msiexec".to_string(), "/i".to_string()]),
        _ => {}
    }
    full.push(path.to_string());
    full.extend_from_slice(args);
    Ok(full)
}

/// Runs the app detached from Klia Store.
#[tauri::command]
pub async fn wine_launch(
    path: String,
    prefix: String,
    args: Vec<String>,
    env: Vec<EnvVar>,
) -> Result<(), String> {
    blocking(move || {
        check_prefix(&prefix)?;
        if !valid_host_path(&path) {
            return Err("file_missing".to_string());
        }
        host_sh("test -f \"$1\"", &[&path]).map_err(|_| "file_missing".to_string())?;
        let full = launch_args(&path, &prefix, &args, &env)?;
        let mut child = host_command("sh")
            .args(["-c", "cd -- \"$1\" || exit 1; shift; exec env \"$@\"", "sh"])
            .args(&full)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Failed to launch app: {e}"))?;
        // Reap the process when it exits so it doesn't linger as a zombie.
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        Ok(())
    })
    .await
}

// ---------------------------------------------------------------------------
// Downloads
// ---------------------------------------------------------------------------

fn sha256_hex(data: &[u8]) -> String {
    Sha256::digest(data)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Downloads `url` to `dest` (inside the app data, which the host also sees),
/// refusing anything whose SHA-256 is not the expected one.
async fn download_verified(url: &str, sha256: &str, dest: &Path) -> Result<(), String> {
    if fs::read(dest).is_ok_and(|data| sha256_hex(&data) == sha256) {
        return Ok(());
    }
    let response = http::github_client()
        .get(url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|_| "download_failed".to_string())?;
    let data = response
        .bytes()
        .await
        .map_err(|_| "download_failed".to_string())?;
    if sha256_hex(&data) != sha256 {
        return Err("checksum_mismatch".to_string());
    }
    dest.parent()
        .map_or(Ok(()), fs::create_dir_all)
        .and_then(|_| fs::write(dest, &data))
        .map_err(|_| "write_failed".to_string())
}

fn tools_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|d| d.join("wine-tools"))
        .map_err(|e| format!("Failed to get app data directory: {e}"))
}

// ---------------------------------------------------------------------------
// DXVK
// ---------------------------------------------------------------------------

struct DxvkRelease {
    version: String,
    url: String,
    sha256: String,
}

fn parse_dxvk_release(release: &Value) -> Option<DxvkRelease> {
    let version = release["tag_name"].as_str()?.trim_start_matches('v');
    if version.is_empty() || !version.chars().all(|c| c.is_ascii_digit() || c == '.') {
        return None;
    }
    let name = format!("dxvk-{version}.tar.gz");
    let asset = release["assets"]
        .as_array()?
        .iter()
        .find(|a| a["name"].as_str() == Some(&name))?;
    Some(DxvkRelease {
        version: version.to_string(),
        url: asset["browser_download_url"].as_str()?.to_string(),
        sha256: asset["digest"].as_str()?.strip_prefix("sha256:")?.to_string(),
    })
}

async fn latest_dxvk() -> Result<DxvkRelease, String> {
    let url = format!("https://api.github.com/repos/{DXVK_REPO}/releases/latest");
    let text = http::github_client()
        .get(&url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|_| "download_failed".to_string())?
        .text()
        .await
        .map_err(|_| "download_failed".to_string())?;
    serde_json::from_str::<Value>(&text)
        .ok()
        .and_then(|v| parse_dxvk_release(&v))
        .ok_or_else(|| "download_failed".to_string())
}

// $1 prefix, $2 archive, $3 name of its top folder, then the DLL names.
// Wine's own DLLs are kept as *.klia-bak so that DXVK can be removed.
const DXVK_COPY: &str = r#"
prefix=$1; archive=$2; top=$3; shift 3
tmp=$(mktemp -d) || exit 1
trap 'rm -rf "$tmp"' EXIT
tar -xzf "$archive" -C "$tmp" || exit 1
win="$prefix/drive_c/windows"
if [ -d "$win/syswow64" ]; then set_of="x64:system32 x32:syswow64"; else set_of="x32:system32"; fi
for pair in $set_of; do
  src="$tmp/$top/${pair%:*}"; dst="$win/${pair#*:}"
  for dll in "$@"; do
    [ -f "$src/$dll.dll" ] || continue
    [ -f "$dst/$dll.dll" ] && [ ! -f "$dst/$dll.dll.klia-bak" ] && cp -- "$dst/$dll.dll" "$dst/$dll.dll.klia-bak"
    rm -f -- "$dst/$dll.dll"
    cp -- "$src/$dll.dll" "$dst/$dll.dll" || exit 1
  done
done
"#;

const DXVK_RESTORE: &str = r#"
prefix=$1; shift
for dir in system32 syswow64; do
  for dll in "$@"; do
    f="$prefix/drive_c/windows/$dir/$dll.dll"
    [ -f "$f.klia-bak" ] && mv -f -- "$f.klia-bak" "$f"
  done
done
exit 0
"#;

fn set_dll_override(prefix: &str, dll: &str, value: &str) -> Result<(), String> {
    let env = prefix_env(prefix);
    run_logged(&[
        "env",
        &env,
        NO_MENU_BUILDER,
        "wine",
        "reg",
        "add",
        "HKCU\\Software\\Wine\\DllOverrides",
        "/v",
        dll,
        "/d",
        value,
        "/f",
    ])
}

/// Puts the latest DXVK into the prefix and returns its version.
#[tauri::command]
pub async fn wine_install_dxvk(app: tauri::AppHandle, prefix: String) -> Result<String, String> {
    let release = latest_dxvk().await?;
    let archive = tools_dir(&app)?.join(format!("dxvk-{}.tar.gz", release.version));
    download_verified(&release.url, &release.sha256, &archive).await?;
    blocking(move || {
        check_prefix(&prefix)?;
        let top = format!("dxvk-{}", release.version);
        let archive = archive.to_string_lossy().to_string();
        let mut args = vec![prefix.as_str(), &archive, &top];
        args.extend(DXVK_DLLS);
        host_sh(DXVK_COPY, &args)?;
        for dll in DXVK_DLLS {
            set_dll_override(&prefix, dll, "native,builtin")?;
        }
        Ok(release.version)
    })
    .await
}

#[tauri::command]
pub async fn wine_remove_dxvk(prefix: String) -> Result<(), String> {
    blocking(move || {
        check_prefix(&prefix)?;
        let mut args = vec![prefix.as_str()];
        args.extend(DXVK_DLLS);
        host_sh(DXVK_RESTORE, &args)?;
        for dll in DXVK_DLLS {
            set_dll_override(&prefix, dll, "builtin")?;
        }
        Ok(())
    })
    .await
}

// ---------------------------------------------------------------------------
// Components (winetricks)
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn wine_install_component(
    app: tauri::AppHandle,
    prefix: String,
    component: String,
) -> Result<(), String> {
    if !COMPONENTS.contains(&component.as_str()) {
        return Err("unknown_component".to_string());
    }
    let has_winetricks =
        blocking(|| Ok(host_sh("command -v winetricks", &[]).is_ok())).await?;
    let script = if has_winetricks {
        None
    } else {
        let dest = tools_dir(&app)?.join("winetricks");
        download_verified(WINETRICKS_URL, WINETRICKS_SHA256, &dest).await?;
        Some(dest.to_string_lossy().to_string())
    };
    blocking(move || {
        check_prefix(&prefix)?;
        let env = prefix_env(&prefix);
        let mut args = vec!["env", &env, NO_MENU_BUILDER];
        match &script {
            Some(path) => args.extend(["sh", path]),
            None => args.push("winetricks"),
        }
        args.extend(["-q", &component]);
        run_logged(&args)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn var(key: &str, value: &str) -> EnvVar {
        EnvVar {
            key: key.into(),
            value: value.into(),
        }
    }

    #[test]
    fn reads_the_host_report() {
        let info = parse_host_info(
            "version\twine-9.0\nvulkan\t1\nprefix\twin32\t/home/a b/.wine\n",
        );
        assert_eq!(info.version.as_deref(), Some("wine-9.0"));
        assert!(info.vulkan && !info.win32 && !info.winetricks);
        assert_eq!(info.prefixes[0].path, "/home/a b/.wine");
        assert_eq!(info.prefixes[0].arch, "win32");
    }

    #[test]
    fn keeps_values_as_single_arguments() {
        let full = launch_args(
            "/home/u/My Apps/a.exe",
            "/home/u/p",
            &["--name=x y".into()],
            &[var("A", "1; rm -rf ~")],
        )
        .unwrap();
        assert_eq!(
            full,
            [
                "/home/u/My Apps",
                "WINEPREFIX=/home/u/p",
                "A=1; rm -rf ~",
                "wine",
                "/home/u/My Apps/a.exe",
                "--name=x y"
            ]
        );
    }

    #[test]
    fn shortcuts_and_packages_need_a_wine_tool() {
        let lnk = launch_args("/a/b.LNK", "/p", &[], &[]).unwrap();
        assert_eq!(lnk[2..], ["wine", "start", "/unix", "/a/b.LNK"]);
        let msi = launch_args("/a/b.msi", "/p", &[], &[]).unwrap();
        assert_eq!(msi[2..], ["wine", "msiexec", "/i", "/a/b.msi"]);
    }

    #[test]
    fn rejects_bad_environment_names() {
        for key in ["", "1A", "A B", "-i", "WINEPREFIX"] {
            assert!(launch_args("/a/b.exe", "/p", &[], &[var(key, "")]).is_err());
        }
    }

    #[test]
    fn only_our_own_prefixes_can_be_deleted() {
        let own = format!("/home/u/{PREFIXES_DIR}/app-1");
        assert!(is_own_prefix(&own, "/home/u"));
        for other in [
            "/home/u/.wine".to_string(),
            format!("/home/u/{PREFIXES_DIR}/"),
            format!("/home/u/{PREFIXES_DIR}/.."),
            format!("/home/u/{PREFIXES_DIR}/a/../.."),
        ] {
            assert!(!is_own_prefix(&other, "/home/u"), "{other}");
        }
    }

    #[test]
    fn picks_the_dxvk_archive_and_its_checksum() {
        let release = json!({"tag_name": "v3.2.1", "assets": [
            {"name": "dxvk-native-3.2.1.tar.gz", "browser_download_url": "n", "digest": "sha256:00"},
            {"name": "dxvk-3.2.1.tar.gz", "browser_download_url": "u", "digest": "sha256:ab"},
        ]});
        let found = parse_dxvk_release(&release).unwrap();
        assert_eq!((found.url.as_str(), found.sha256.as_str()), ("u", "ab"));
        assert!(parse_dxvk_release(&json!({"tag_name": "../x", "assets": []})).is_none());
    }
}
