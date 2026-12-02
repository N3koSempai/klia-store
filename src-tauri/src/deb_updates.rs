//! Updates for installed `.deb` apps from the APT repositories the user already
//! configured. klia-store never adds repositories, keys or downloads packages on
//! its own: apt does the fetching and the signature verification.
//!
//! Security model:
//! - Detection and planning are read-only and unprivileged.
//! - Package names and versions are validated and only ever travel as positional
//!   shell arguments.
//! - Every apply is gated by a fresh `apt-get -s` simulation that must match the
//!   plan the user reviewed. Removals, downgrades, held or unauthenticated
//!   packages block it.
//! - The privileged run pins `package=version` and never passes `--allow-*`.

use crate::debs::is_valid_deb_package_name;
use crate::*;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::Emitter;
use tauri_plugin_shell::process::CommandEvent;
use tauri_plugin_shell::ShellExt;

const MAX_PACKAGES: usize = 500;
const OUTPUT_EVENT: &str = "deb-update-output";

/// Flags shared by the simulation and the real run, so what is simulated is what
/// gets executed. `--only-upgrade` never installs a requested package that is
/// missing; the conffile options keep the user's edited configuration without
/// prompting.
macro_rules! apt_install_flags {
    () => {
        "-y --only-upgrade -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold"
    };
}

const STATUS_SCRIPT: &str = r#"LANG=C
LC_ALL=C
export LANG LC_ALL
policy=$(apt-cache policy "$@" 2>/dev/null)
echo "@@POLICY@@"
printf '%s\n' "$policy"
echo "@@NEWER@@"
printf '%s\n' "$policy" \
  | awk '/^[^ ].*:$/{split($0,n,":"); p=n[1]}
         $1=="Installed:"{i=$2}
         $1=="Candidate:" && $2!="(none)" && i!="(none)" && $2!=i {print p, i, $2}' \
  | while read -r p inst cand; do
      dpkg --compare-versions "$cand" gt "$inst" && printf '%s\n' "$p"
    done
echo "@@HOLD@@"
apt-mark showhold 2>/dev/null
echo "@@UPGRADE@@"
apt-get -s upgrade 2>/dev/null
echo "@@STAMP@@"
for f in /var/lib/apt/periodic/update-success-stamp /var/lib/apt/periodic/update-stamp /var/lib/apt/lists/partial /var/lib/apt/lists; do
  stat -c %Y "$f" 2>/dev/null
done
exit 0"#;

const PLAN_SCRIPT: &str = concat!(
    r#"LANG=C
LC_ALL=C
export LANG LC_ALL
echo "@@HOLD@@"
apt-mark showhold 2>/dev/null
echo "@@SIM@@"
apt-get -s "#,
    apt_install_flags!(),
    r#" install "$@" 2>&1
code=$?
echo "@@SIMEXIT@@"
printf '%s\n' "$code""#
);

/// stdin is closed so a debconf or dpkg question can never hang the app: it
/// reads EOF and takes the safe default (or fails). `--disable-internal-agent`
/// makes a session without a polkit agent fail cleanly.
const APPLY_SCRIPT: &str = concat!(
    "exec pkexec --disable-internal-agent apt-get install ",
    apt_install_flags!(),
    r#" --no-remove -o DPkg::Lock::Timeout=60 "$@" </dev/null"#
);

const REFRESH_SCRIPT: &str =
    "exec pkexec --disable-internal-agent apt-get update -o DPkg::Lock::Timeout=60 </dev/null";

#[derive(Serialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub enum DebUpdateState {
    /// A newer version is available and can be requested.
    Update,
    Current,
    /// No configured repository offers this package: apt cannot know whether it
    /// is outdated, which is not the same as being up to date.
    NoSource,
    /// The user pinned it with `apt-mark hold`.
    Held,
    /// Ubuntu phased rollout: apt is deferring it on this machine.
    Deferred,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct DebUpdateStatus {
    pub package: String,
    pub installed_version: String,
    pub candidate_version: String,
    pub state: DebUpdateState,
    /// Repository the candidate comes from (URL and suite).
    pub origin: Option<String>,
}

#[derive(Serialize, Default)]
pub struct DebUpdatesReport {
    pub packages: Vec<DebUpdateStatus>,
    /// Unix seconds of the last package list refresh, when it can be told.
    pub lists_updated_at: Option<u64>,
}

#[derive(Deserialize, Debug, Clone)]
pub struct DebTarget {
    pub package: String,
    pub version: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct DebPlanChange {
    pub package: String,
    /// `None` for a new dependency.
    pub from: Option<String>,
    pub to: String,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum DebBlockCode {
    Held,
    Removals,
    Downgrade,
    Unauthenticated,
    AptError,
    /// A requested version is not part of what apt would do.
    Stale,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct DebPlanBlock {
    pub code: DebBlockCode,
    pub detail: String,
}

#[derive(Serialize, Default)]
pub struct DebUpdatePlan {
    pub changes: Vec<DebPlanChange>,
    pub blocked: Option<DebPlanBlock>,
}

// ------------------------------------------------------------------ parsing

fn sections(raw: &str) -> HashMap<&str, Vec<&str>> {
    let mut out: HashMap<&str, Vec<&str>> = HashMap::new();
    let mut current = "";
    for line in raw.lines() {
        match line.strip_prefix("@@").and_then(|l| l.strip_suffix("@@")) {
            Some(name) => current = name,
            None => out.entry(current).or_default().push(line),
        }
    }
    out
}

#[derive(Default, Debug)]
struct Policy {
    installed: String,
    candidate: String,
    /// Remote sources listed under the candidate version.
    candidate_origin: Option<String>,
    /// Any remote source in the version table.
    any_origin: Option<String>,
}

/// Parses `apt-cache policy a b c`. In the version table, version lines are
/// indented 1–5 columns and their sources 8; `/var/lib/dpkg/status` is the
/// local install record, not a source of updates.
fn parse_policy(lines: &[&str]) -> HashMap<String, Policy> {
    let mut out: HashMap<String, Policy> = HashMap::new();
    let mut name = String::new();
    let mut version = String::new();

    for line in lines {
        let trimmed = line.trim();
        let indent = line.len() - line.trim_start().len();
        if indent == 0 {
            if let Some(header) = trimmed.strip_suffix(':') {
                // Foreign architectures print as `name:arch:`.
                name = header.split(':').next().unwrap_or("").to_string();
                version.clear();
                out.entry(name.clone()).or_default();
            }
            continue;
        }
        let Some(policy) = out.get_mut(&name) else {
            continue;
        };
        if let Some(rest) = trimmed.strip_prefix("Installed:") {
            policy.installed = rest.trim().to_string();
        } else if let Some(rest) = trimmed.strip_prefix("Candidate:") {
            policy.candidate = rest.trim().to_string();
        } else if trimmed.starts_with("Version table:") {
            continue;
        } else if indent >= 8 {
            let mut parts = trimmed.split_whitespace();
            let _priority = parts.next();
            let Some(location) = parts.next() else {
                continue;
            };
            if location == "/var/lib/dpkg/status" {
                continue;
            }
            let origin = match parts.next() {
                Some(suite) => format!("{location} {suite}"),
                None => location.to_string(),
            };
            if version == policy.candidate && policy.candidate_origin.is_none() {
                policy.candidate_origin = Some(origin.clone());
            }
            policy.any_origin.get_or_insert(origin);
        } else {
            let mut parts = trimmed.split_whitespace();
            let first = parts.next().unwrap_or("");
            version = if first == "***" {
                parts.next().unwrap_or("").to_string()
            } else {
                first.to_string()
            };
        }
    }
    out
}

/// Names listed in the indented block that follows a header containing `marker`.
fn indented_block(lines: &[&str], marker: &str) -> HashSet<String> {
    let mut out = HashSet::new();
    let mut inside = false;
    for line in lines {
        if !line.starts_with(' ') {
            inside = line.contains(marker);
            continue;
        }
        if inside {
            out.extend(
                line.split_whitespace()
                    .map(|n| n.split(':').next().unwrap_or(n).to_string()),
            );
        }
    }
    out
}

fn build_report(raw: &str, requested: &[String]) -> DebUpdatesReport {
    let parts = sections(raw);
    let lines = |name: &str| parts.get(name).cloned().unwrap_or_default();
    let policies = parse_policy(&lines("POLICY"));
    let newer: HashSet<&str> = lines("NEWER").iter().map(|l| l.trim()).collect();
    let held: HashSet<&str> = lines("HOLD")
        .iter()
        .map(|l| l.trim().split(':').next().unwrap_or(""))
        .collect();
    let deferred = indented_block(&lines("UPGRADE"), "deferred due to phasing");

    let packages = requested
        .iter()
        .filter_map(|package| {
            let policy = policies.get(package)?;
            if policy.installed.is_empty() || policy.installed == "(none)" {
                return None;
            }
            let state = if policy.any_origin.is_none() {
                DebUpdateState::NoSource
            } else if !newer.contains(package.as_str()) {
                DebUpdateState::Current
            } else if held.contains(package.as_str()) {
                DebUpdateState::Held
            } else if deferred.contains(package) {
                DebUpdateState::Deferred
            } else {
                DebUpdateState::Update
            };
            Some(DebUpdateStatus {
                package: package.clone(),
                installed_version: policy.installed.clone(),
                candidate_version: policy.candidate.clone(),
                state,
                origin: policy
                    .candidate_origin
                    .clone()
                    .or_else(|| policy.any_origin.clone()),
            })
        })
        .collect();

    DebUpdatesReport {
        packages,
        lists_updated_at: lines("STAMP")
            .iter()
            .filter_map(|l| l.trim().parse::<u64>().ok())
            .max(),
    }
}

/// `Inst name [old] (new Origin:suite [arch])`; new packages have no `[old]`.
fn parse_inst_line(line: &str) -> Option<DebPlanChange> {
    let rest = line.strip_prefix("Inst ")?;
    let (head, tail) = rest.split_once('(')?;
    let mut head = head.split_whitespace();
    let package = head.next()?.to_string();
    let from = head
        .next()
        .and_then(|v| v.strip_prefix('['))
        .and_then(|v| v.strip_suffix(']'))
        .map(str::to_string);
    let to = tail.split_whitespace().next()?.to_string();
    Some(DebPlanChange { package, from, to })
}

/// Turns the simulation into the plan shown to the user. Fails closed: anything
/// that cannot be proven to be a plain upgrade of the requested versions blocks.
fn build_plan(raw: &str, targets: &[DebTarget]) -> DebUpdatePlan {
    let parts = sections(raw);
    let lines = |name: &str| parts.get(name).cloned().unwrap_or_default();
    let sim = lines("SIM");
    let exit = lines("SIMEXIT")
        .first()
        .and_then(|l| l.trim().parse::<i32>().ok());

    let mut changes: Vec<DebPlanChange> = sim.iter().filter_map(|l| parse_inst_line(l)).collect();
    changes.sort();

    let removals: Vec<&str> = sim
        .iter()
        .filter_map(|l| l.strip_prefix("Remv ").or_else(|| l.strip_prefix("Purg ")))
        .filter_map(|l| l.split_whitespace().next())
        .collect();

    let held: HashSet<&str> = lines("HOLD")
        .iter()
        .map(|l| l.trim().split(':').next().unwrap_or(""))
        .filter(|l| !l.is_empty())
        .collect();
    let held_touched: Vec<&str> = targets
        .iter()
        .map(|t| t.package.as_str())
        .chain(changes.iter().map(|c| c.package.as_str()))
        .filter(|p| held.contains(p.split(':').next().unwrap_or(p)))
        .collect();

    let has = |needle: &str| sim.iter().any(|l| l.contains(needle));
    let stale: Vec<String> = targets
        .iter()
        .filter(|t| {
            !changes.iter().any(|c| {
                c.package.split(':').next() == Some(t.package.as_str()) && c.to == t.version
            })
        })
        .map(|t| format!("{}={}", t.package, t.version))
        .collect();

    let block = |code, detail: String| Some(DebPlanBlock { code, detail });
    let blocked = if !held_touched.is_empty() || has("held packages will be changed") {
        block(DebBlockCode::Held, held_touched.join(", "))
    } else if !removals.is_empty() || has("packages will be REMOVED") {
        block(DebBlockCode::Removals, removals.join(", "))
    } else if has("will be DOWNGRADED") {
        block(DebBlockCode::Downgrade, String::new())
    } else if has("cannot be authenticated") {
        block(DebBlockCode::Unauthenticated, String::new())
    } else if exit != Some(0) {
        let errors: Vec<&str> = sim
            .iter()
            .copied()
            .filter(|l| l.starts_with("E:"))
            .collect();
        block(DebBlockCode::AptError, errors.join(" "))
    } else if !stale.is_empty() {
        block(DebBlockCode::Stale, stale.join(", "))
    } else {
        None
    };

    DebUpdatePlan { changes, blocked }
}

// --------------------------------------------------------------- validation

/// Debian version syntax (deb-version(7)): `[epoch:]upstream[-revision]`.
fn is_valid_deb_version(version: &str) -> bool {
    version.len() <= 200
        && version.starts_with(|c: char| c.is_ascii_digit())
        && version
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '+' | '-' | '~' | ':'))
}

/// Builds the pinned `package=version` arguments, rejecting anything malformed.
/// A trailing `-` or `+` on a bare name means remove/install to apt; pinning a
/// version that starts with a digit rules that reading out.
fn target_args(targets: &[DebTarget]) -> Result<Vec<String>, String> {
    if targets.is_empty() || targets.len() > MAX_PACKAGES {
        return Err("Invalid number of packages".to_string());
    }
    let mut seen = HashSet::new();
    targets
        .iter()
        .map(|t| {
            if !is_valid_deb_package_name(&t.package) {
                return Err(format!("Invalid package name: {}", t.package));
            }
            if !is_valid_deb_version(&t.version) {
                return Err(format!("Invalid version: {}", t.version));
            }
            if !seen.insert(t.package.as_str()) {
                return Err(format!("Duplicated package: {}", t.package));
            }
            Ok(format!("{}={}", t.package, t.version))
        })
        .collect()
}

// ---------------------------------------------------------------- execution

/// `program` and arguments to run `script` on the host with `args` as `$1…`.
fn host_command(is_flatpak: bool, script: &str, args: &[String]) -> (&'static str, Vec<String>) {
    let mut argv: Vec<String> = Vec::new();
    let program = if is_flatpak {
        argv.extend(["--host".to_string(), "sh".to_string()]);
        "flatpak-spawn"
    } else {
        "sh"
    };
    argv.extend(["-c".to_string(), script.to_string(), "sh".to_string()]);
    argv.extend_from_slice(args);
    (program, argv)
}

async fn read_host(
    app: &tauri::AppHandle,
    script: &str,
    args: &[String],
) -> Result<String, String> {
    let (program, argv) = host_command(is_running_in_flatpak(), script, args);
    let output = app
        .shell()
        .command(program)
        .args(argv)
        .output()
        .await
        .map_err(|e| format!("Failed to execute {program}: {e}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

async fn stream_host(app: &tauri::AppHandle, script: &str, args: &[String]) -> Result<i32, String> {
    let (program, argv) = host_command(is_running_in_flatpak(), script, args);
    let (mut rx, _child) = app
        .shell()
        .command(program)
        .args(argv)
        .spawn()
        .map_err(|e| format!("Failed to spawn {program}: {e}"))?;

    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stdout(line) | CommandEvent::Stderr(line) => {
                let _ = app.emit(OUTPUT_EVENT, String::from_utf8_lossy(&line).to_string());
            }
            CommandEvent::Error(err) => {
                let _ = app.emit(OUTPUT_EVENT, err);
            }
            CommandEvent::Terminated(payload) => return Ok(payload.code.unwrap_or(-1)),
            _ => {}
        }
    }
    Ok(-1)
}

/// Only one privileged apt operation at a time.
static APT_BUSY: AtomicBool = AtomicBool::new(false);

struct AptGuard;

impl AptGuard {
    fn acquire() -> Result<Self, String> {
        APT_BUSY
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map(|_| AptGuard)
            .map_err(|_| "apt_busy".to_string())
    }
}

impl Drop for AptGuard {
    fn drop(&mut self) {
        APT_BUSY.store(false, Ordering::SeqCst);
    }
}

#[tauri::command]
pub async fn get_deb_updates(
    app: tauri::AppHandle,
    packages: Vec<String>,
) -> Result<DebUpdatesReport, String> {
    let valid: Vec<String> = packages
        .into_iter()
        .filter(|p| is_valid_deb_package_name(p))
        .take(MAX_PACKAGES)
        .collect();
    // `apt-cache policy` without arguments prints the global policy instead.
    if valid.is_empty() {
        return Ok(DebUpdatesReport::default());
    }
    let raw = read_host(&app, STATUS_SCRIPT, &valid).await?;
    Ok(build_report(&raw, &valid))
}

#[tauri::command]
pub async fn plan_deb_updates(
    app: tauri::AppHandle,
    targets: Vec<DebTarget>,
) -> Result<DebUpdatePlan, String> {
    let args = target_args(&targets)?;
    let raw = read_host(&app, PLAN_SCRIPT, &args).await?;
    Ok(build_plan(&raw, &targets))
}

/// Applies exactly the plan the user reviewed, in one transaction. Returns the
/// exit code of `pkexec apt-get`. Errors `plan_changed`, `plan_blocked` and
/// `apt_busy` mean nothing was executed.
#[tauri::command]
pub async fn apply_deb_updates(
    app: tauri::AppHandle,
    targets: Vec<DebTarget>,
    mut reviewed: Vec<DebPlanChange>,
) -> Result<i32, String> {
    let args = target_args(&targets)?;
    let _guard = AptGuard::acquire()?;

    let raw = read_host(&app, PLAN_SCRIPT, &args).await?;
    let plan = build_plan(&raw, &targets);
    if plan.blocked.is_some() {
        return Err("plan_blocked".to_string());
    }
    reviewed.sort();
    if plan.changes != reviewed {
        return Err("plan_changed".to_string());
    }

    stream_host(&app, APPLY_SCRIPT, &args).await
}

/// `apt-get update` through polkit. Refreshes the lists of the repositories that
/// are already configured; it installs nothing.
#[tauri::command]
pub async fn refresh_deb_sources(app: tauri::AppHandle) -> Result<i32, String> {
    let _guard = AptGuard::acquire()?;
    stream_host(&app, REFRESH_SCRIPT, &[]).await
}

#[cfg(test)]
mod tests {
    use super::*;

    const STATUS: &str = "@@POLICY@@
chrome:
  Installed: 1.0-1
  Candidate: 2.0-1
  Version table:
     2.0-1 500
        500 https://dl.google.com/linux/chrome/deb stable/main amd64 Packages
 *** 1.0-1 100
        100 /var/lib/dpkg/status
code:
  Installed: 1.100
  Candidate: 1.100
  Version table:
 *** 1.100 100
        100 /var/lib/dpkg/status
vlc:
  Installed: 3.0
  Candidate: 3.0
  Version table:
 *** 3.0 500
        500 http://archive.ubuntu.com/ubuntu noble/universe amd64 Packages
        100 /var/lib/dpkg/status
steam:i386:
  Installed: 1.0
  Candidate: 1.1
  Version table:
     1.1 500
        500 https://repo.steampowered.com/steam stable/steam i386 Packages
 *** 1.0 100
        100 /var/lib/dpkg/status
slow:
  Installed: 1.0
  Candidate: 1.1
  Version table:
     1.1 500 (phased 10%)
        500 http://archive.ubuntu.com/ubuntu noble-updates/main amd64 Packages
 *** 1.0 100
        100 /var/lib/dpkg/status
@@NEWER@@
chrome
steam
slow
@@HOLD@@
steam
@@UPGRADE@@
The following upgrades have been deferred due to phasing:
  slow
0 upgraded, 0 newly installed, 0 to remove and 1 not upgraded.
@@STAMP@@
100
300
200";

    fn names(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn classifies_every_state() {
        let report = build_report(STATUS, &names(&["chrome", "code", "vlc", "steam", "slow"]));
        let states: Vec<DebUpdateState> = report.packages.iter().map(|p| p.state).collect();
        assert_eq!(
            states,
            [
                DebUpdateState::Update,
                DebUpdateState::NoSource,
                DebUpdateState::Current,
                DebUpdateState::Held,
                DebUpdateState::Deferred,
            ]
        );
        assert_eq!(
            report.packages[0].origin.as_deref(),
            Some("https://dl.google.com/linux/chrome/deb stable/main")
        );
        assert_eq!(report.packages[1].origin, None);
        assert_eq!(report.lists_updated_at, Some(300));
    }

    fn target(package: &str, version: &str) -> DebTarget {
        DebTarget {
            package: package.to_string(),
            version: version.to_string(),
        }
    }

    fn sim(body: &str, code: i32) -> String {
        format!("@@HOLD@@\n@@SIM@@\n{body}\n@@SIMEXIT@@\n{code}")
    }

    #[test]
    fn plain_upgrade_with_new_dependency_is_allowed() {
        let raw = sim(
            "Inst libnew (2.0 Ubuntu:24.04/noble [amd64])\nInst app [1.0] (1.1 Ubuntu:24.04/noble [amd64])\nConf app (1.1 Ubuntu:24.04/noble [amd64])",
            0,
        );
        let plan = build_plan(&raw, &[target("app", "1.1")]);
        assert_eq!(plan.blocked, None);
        assert_eq!(plan.changes.len(), 2);
        assert_eq!(plan.changes[0].from.as_deref(), Some("1.0"));
        assert_eq!(plan.changes[1].from, None);
    }

    fn code_of(raw: &str, targets: &[DebTarget]) -> Option<DebBlockCode> {
        build_plan(raw, targets).blocked.map(|b| b.code)
    }

    #[test]
    fn unsafe_plans_are_blocked() {
        let t = [target("app", "1.1")];
        let inst = "Inst app [1.0] (1.1 X [amd64])";
        assert_eq!(
            code_of(&sim(&format!("Remv other [1.0]\n{inst}"), 0), &t),
            Some(DebBlockCode::Removals)
        );
        assert_eq!(
            code_of(
                &sim(
                    &format!("The following packages will be DOWNGRADED:\n  x\n{inst}"),
                    0
                ),
                &t
            ),
            Some(DebBlockCode::Downgrade)
        );
        assert_eq!(
            code_of(
                &sim(
                    &format!("WARNING: The following packages cannot be authenticated!\n{inst}"),
                    0
                ),
                &t
            ),
            Some(DebBlockCode::Unauthenticated)
        );
        assert_eq!(
            code_of(&sim("E: Unable to correct problems", 100), &t),
            Some(DebBlockCode::AptError)
        );
        assert_eq!(code_of(&sim("", 0), &t), Some(DebBlockCode::Stale));
        assert_eq!(
            code_of(&sim("Inst app [1.0] (1.2 X [amd64])", 0), &t),
            Some(DebBlockCode::Stale)
        );
        assert_eq!(
            code_of(
                &format!("@@HOLD@@\napp\n@@SIM@@\n{inst}\n@@SIMEXIT@@\n0"),
                &t
            ),
            Some(DebBlockCode::Held)
        );
        // A truncated run (no exit marker) never passes.
        assert_eq!(
            code_of(&format!("@@SIM@@\n{inst}"), &t),
            Some(DebBlockCode::AptError)
        );
    }

    #[test]
    fn targets_are_validated_and_pinned() {
        assert_eq!(
            target_args(&[target("g++", "4:13.2.0-7ubuntu1~x")]).unwrap(),
            ["g++=4:13.2.0-7ubuntu1~x"]
        );
        for bad in [
            target("-oAPT::x=1", "1"),
            target("app", ""),
            target("app", "1 --allow-downgrades"),
            target("app", "1;id"),
            target("app", "-1"),
            target("App", "1"),
        ] {
            assert!(target_args(&[bad.clone()]).is_err(), "{bad:?}");
        }
        assert!(target_args(&[]).is_err());
        assert!(target_args(&[target("a1", "1"), target("a1", "2")]).is_err());
    }

    #[test]
    fn privileged_scripts_never_relax_apt() {
        assert!(APPLY_SCRIPT.contains("--no-remove"));
        assert!(APPLY_SCRIPT.contains("--only-upgrade"));
        assert!(APPLY_SCRIPT.contains("</dev/null"));
        for script in [APPLY_SCRIPT, PLAN_SCRIPT, REFRESH_SCRIPT] {
            assert!(!script.contains("--allow"));
            assert!(!script.contains("--force-yes"));
        }
        assert!(!PLAN_SCRIPT.contains("pkexec"));
        assert!(!STATUS_SCRIPT.contains("pkexec"));
    }

    #[test]
    fn arguments_stay_positional_in_the_sandbox() {
        let (program, argv) = host_command(true, "script", &names(&["a=1"]));
        assert_eq!(program, "flatpak-spawn");
        assert_eq!(argv, ["--host", "sh", "-c", "script", "sh", "a=1"]);
        let (program, argv) = host_command(false, "script", &[]);
        assert_eq!(program, "sh");
        assert_eq!(argv, ["-c", "script", "sh"]);
    }

    /// Runs the real read-only scripts against this machine's apt database.
    /// `cargo test -- --ignored live_read_only --nocapture`
    #[test]
    #[ignore]
    fn live_read_only() {
        let run = |script: &str, args: &[String]| {
            let (program, argv) = host_command(false, script, args);
            let out = std::process::Command::new(program)
                .args(argv)
                .output()
                .unwrap();
            String::from_utf8_lossy(&out.stdout).to_string()
        };
        let packages: Vec<String> = std::env::var("DEB_PACKAGES")
            .unwrap_or_else(|_| "vlc code flatpak google-chrome-stable".to_string())
            .split_whitespace()
            .map(str::to_string)
            .collect();
        let report = build_report(&run(STATUS_SCRIPT, &packages), &packages);
        for p in &report.packages {
            println!("{p:?}");
        }
        println!("lists_updated_at={:?}", report.lists_updated_at);

        let targets: Vec<DebTarget> = report
            .packages
            .iter()
            .filter(|p| p.state == DebUpdateState::Update)
            .map(|p| target(&p.package, &p.candidate_version))
            .collect();
        if !targets.is_empty() {
            let args = target_args(&targets).unwrap();
            let plan = build_plan(&run(PLAN_SCRIPT, &args), &targets);
            println!("changes={:#?}\nblocked={:?}", plan.changes, plan.blocked);
        }
    }
}
