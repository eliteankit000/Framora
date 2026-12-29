#![cfg(windows)]

use framora_core::db::LocalDatabase;
use framora_sandbox::wait_pids_terminated;
use framora_supervisor::registry::ToolPathsConfig;
use framora_tools::catalog::{curated_catalog, ToolSupportStatus};
use framora_tools::manager::{ToolManager, ToolManagerConfig};
use framora_tools::validator::{sha256_str_hex, InstallActor, InstallTriggerSource};
use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;
use url::Url;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(|p| p.parent())
        .expect("crates/framora-tools sits 2 levels below repo root")
        .to_path_buf()
}

fn sha256_bytes_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    hex::encode(h.finalize())
}

fn file_uri(path: &Path) -> String {
    Url::from_file_path(path)
        .expect("valid file URI")
        .to_string()
}

fn build_zip_bytes(entries: Vec<(&str, Vec<u8>, CompressionMethod)>) -> Vec<u8> {
    let mut cursor = std::io::Cursor::new(Vec::new());
    {
        let mut zw = ZipWriter::new(&mut cursor);
        for (name, data, method) in entries {
            let opts = SimpleFileOptions::default().compression_method(method);
            zw.start_file(name, opts).expect("zip start_file");
            zw.write_all(&data).expect("zip write");
        }
        zw.finish().expect("zip finish");
    }
    cursor.into_inner()
}

fn build_pure_python_wheel(pkg_name: &str, version: &str, init_py: &str) -> (String, Vec<u8>) {
    let dist = format!("{pkg_name}-{version}.dist-info");
    let metadata = format!("Metadata-Version: 2.1\nName: {pkg_name}\nVersion: {version}\n");
    let wheel = "Wheel-Version: 1.0\nGenerator: framora-gate3-test\nRoot-Is-Purelib: true\nTag: py3-none-any\n";
    let init_path = format!("{pkg_name}/__init__.py");
    let meta_path = format!("{dist}/METADATA");
    let wheel_path = format!("{dist}/WHEEL");
    let record_path = format!("{dist}/RECORD");
    let record = format!("{init_path},,\n{meta_path},,\n{wheel_path},,\n{record_path},,\n");
    let bytes = build_zip_bytes(vec![
        (
            &init_path,
            init_py.as_bytes().to_vec(),
            CompressionMethod::Deflated,
        ),
        (
            &meta_path,
            metadata.into_bytes(),
            CompressionMethod::Deflated,
        ),
        (
            &wheel_path,
            wheel.as_bytes().to_vec(),
            CompressionMethod::Deflated,
        ),
        (
            &record_path,
            record.into_bytes(),
            CompressionMethod::Deflated,
        ),
    ]);
    let filename = format!("{pkg_name}-{version}-py3-none-any.whl");
    (filename, bytes)
}

#[test]
fn gate3_catalog_trust_boundaries_admin_block_and_untrusted_triggers() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let cfg = ToolPathsConfig::discover_from_env_and_path(&repo_root());
    let mgr = ToolManager::new(ToolManagerConfig::new(
        tmp.path().join("tools-root"),
        cfg.python_exe,
    ));

    // Verify unsupported / disabled tools give clear explanations (no hard-coded unowned domains either)
    let catalog = curated_catalog();
    assert!(catalog
        .iter()
        .any(|t| t.id == "blender-lts" && t.license.contains("GPL")));
    assert!(catalog
        .iter()
        .any(|t| t.id == "kokoro" && t.license.contains("GPL")));
    for disabled_id in ["hyperframes", "threejs"] {
        let spec = catalog.iter().find(|t| t.id == disabled_id).unwrap();
        assert_eq!(spec.support_status, ToolSupportStatus::Disabled);
        let err = mgr
            .preview_store_install(
                disabled_id,
                InstallTriggerSource::InteractiveUserClick,
                InstallActor::HumanUser,
                None,
                None,
                false,
            )
            .unwrap_err();
        assert!(
            err.contains("TOOL_DISABLED") && err.contains("GAP-01"),
            "{err}"
        );
    }
    let admin_err = mgr
        .preview_store_install(
            "admin-msi",
            InstallTriggerSource::InteractiveUserClick,
            InstallActor::HumanUser,
            None,
            None,
            false,
        )
        .unwrap_err();
    assert!(admin_err.contains("TOOL_UNSUPPORTED"), "{admin_err}");

    // Untrusted text from videos, web pages, projects, and AI cannot trigger OR approve installs
    for bad_source in [
        InstallTriggerSource::VideoTranscriptText,
        InstallTriggerSource::WebPageText,
        InstallTriggerSource::ProjectFileText,
        InstallTriggerSource::AiAssistantProposal,
    ] {
        let err_store = mgr
            .preview_store_install(
                "blender-lts",
                bad_source,
                InstallActor::HumanUser,
                None,
                None,
                false,
            )
            .unwrap_err();
        assert!(err_store.contains("UNTRUSTED_INSTALL_TRIGGER_REJECTED"));

        let err_cmd = mgr
            .preview_command_install(
                "pip install pillow==13.0.0",
                bad_source,
                InstallActor::HumanUser,
                true,
            )
            .unwrap_err();
        assert!(err_cmd.contains("UNTRUSTED_INSTALL_TRIGGER_REJECTED"));
    }

    // Simple mode blocks Advanced command installs; Advanced mode requires preview + human approval
    let simple_err = mgr
        .preview_command_install(
            "pip install pillow==13.0.0",
            InstallTriggerSource::AdvancedUserCommandBar,
            InstallActor::HumanUser,
            false,
        )
        .unwrap_err();
    assert!(simple_err.contains("ADVANCED_MODE_REQUIRED"));

    let valid_prev = mgr
        .preview_store_install(
            "blender-lts",
            InstallTriggerSource::InteractiveUserClick,
            InstallActor::HumanUser,
            None,
            None,
            false,
        )
        .expect("blender preview");
    let ai_approve_err = mgr
        .approve_preview(
            &valid_prev.preview_id,
            InstallActor::AiAssistant,
            InstallTriggerSource::InteractiveUserClick,
            false,
        )
        .unwrap_err();
    assert!(ai_approve_err.contains("AI_AND_UNTRUSTED_INSTALL_FORBIDDEN"));
}

#[test]
fn gate3_real_archive_store_install_run_offline_and_uninstall_plus_tamper_guards() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let tools_root = tmp.path().join("store-tools");
    let fixture_dir = tmp.path().join("archive-fixtures");
    std::fs::create_dir_all(&fixture_dir).expect("mkdir archive-fixtures");

    let root = repo_root();
    let cfg = ToolPathsConfig::discover_from_env_and_path(&root);
    let ffmpeg_exe = cfg
        .ffmpeg_exe
        .expect("ffmpeg installed for archive fixture");
    let ffmpeg_bytes = std::fs::read(&ffmpeg_exe).expect("read ffmpeg binary");

    let good_zip = build_zip_bytes(vec![(
        "bin/ffmpeg.exe",
        ffmpeg_bytes,
        CompressionMethod::Stored,
    )]);
    let good_sha = sha256_bytes_hex(&good_zip);
    let good_path = fixture_dir.join("ffmpeg-lgpl.zip");
    std::fs::write(&good_path, &good_zip).expect("write good zip");

    let badhash_zip = build_zip_bytes(vec![(
        "bin/ffmpeg.exe",
        b"tampered".to_vec(),
        CompressionMethod::Stored,
    )]);
    let bad_path = fixture_dir.join("badhash.zip");
    std::fs::write(&bad_path, &badhash_zip).expect("write badhash zip");

    let zipslip_zip = build_zip_bytes(vec![
        (
            "../../outside_zipslip.txt",
            b"pwned".to_vec(),
            CompressionMethod::Stored,
        ),
        (
            "bin/ffmpeg.exe",
            b"stub".to_vec(),
            CompressionMethod::Stored,
        ),
    ]);
    let zipslip_sha = sha256_bytes_hex(&zipslip_zip);
    let zipslip_path = fixture_dir.join("zipslip.zip");
    std::fs::write(&zipslip_path, &zipslip_zip).expect("write zipslip zip");

    let mut mgr_cfg = ToolManagerConfig::new(tools_root.clone(), cfg.python_exe.clone());
    mgr_cfg.allowed_test_fixture_dir = Some(fixture_dir.clone());
    let mgr = ToolManager::new(mgr_cfg);
    let db = LocalDatabase::open_in_memory().expect("db");

    // 1. Checksum mismatch must fail closed BEFORE extracting
    let prev_bad = mgr
        .preview_store_install(
            "ffmpeg-lgpl",
            InstallTriggerSource::InteractiveUserClick,
            InstallActor::HumanUser,
            Some(&file_uri(&bad_path)),
            Some(&good_sha),
            false,
        )
        .expect("preview badhash");
    let rec_bad = mgr
        .approve_preview(
            &prev_bad.preview_id,
            InstallActor::HumanUser,
            InstallTriggerSource::InteractiveUserClick,
            false,
        )
        .expect("approve badhash");
    let bad_err = mgr.execute_install(&db, &rec_bad, false).unwrap_err();
    assert!(bad_err.contains("CHECKSUM_MISMATCH"), "{bad_err}");
    assert!(mgr.list_installed(&db).unwrap().is_empty());

    // 2. Zip-slip malicious archive must fail closed and leave no outside file
    let prev_slip = mgr
        .preview_store_install(
            "ffmpeg-lgpl",
            InstallTriggerSource::InteractiveUserClick,
            InstallActor::HumanUser,
            Some(&file_uri(&zipslip_path)),
            Some(&zipslip_sha),
            false,
        )
        .expect("preview zipslip");
    let rec_slip = mgr
        .approve_preview(
            &prev_slip.preview_id,
            InstallActor::HumanUser,
            InstallTriggerSource::InteractiveUserClick,
            false,
        )
        .expect("approve zipslip");
    let slip_err = mgr.execute_install(&db, &rec_slip, false).unwrap_err();
    assert!(
        !slip_err.is_empty()
            && !tools_root.join("outside_zipslip.txt").exists()
            && !tmp.path().join("outside_zipslip.txt").exists(),
        "zip-slip must fail closed cleanly: {slip_err}"
    );

    // 3. Valid real archive install -> SQLite + log + run offline inside AppContainerZeroCap -> uninstall
    let prev_ok = mgr
        .preview_store_install(
            "ffmpeg-lgpl",
            InstallTriggerSource::InteractiveUserClick,
            InstallActor::HumanUser,
            Some(&file_uri(&good_path)),
            Some(&good_sha),
            false,
        )
        .expect("preview valid");
    assert!(
        prev_ok.admin_blocked
            && prev_ok.internet_only_during_install
            && prev_ok.runtime_network_off
    );
    let receipt = mgr
        .approve_preview(
            &prev_ok.preview_id,
            InstallActor::HumanUser,
            InstallTriggerSource::InteractiveUserClick,
            false,
        )
        .expect("approve valid");

    let installed = mgr
        .execute_install(&db, &receipt, false)
        .expect("install valid archive");
    assert_eq!(installed.sha256, good_sha);
    assert_eq!(installed.health_status, "healthy");
    assert!(installed
        .install_dir
        .join("bin")
        .join("ffmpeg.exe")
        .is_file());
    let log_path = installed.install_log_path.as_ref().expect("log written");
    let log_text = std::fs::read_to_string(log_path).expect("read log");
    assert!(log_text.contains("[ZERO_CAP_SMOKE_OK]"), "{log_text}");
    assert!(
        mgr.execute_install(&db, &receipt, false).is_err(),
        "replay rejected"
    );

    // Run installed tool inside AppContainerZeroCap (network OFF)
    let run_scratch = tmp.path().join("run-scratch");
    std::fs::create_dir_all(&run_scratch).expect("mkdir scratch");
    let run_out = mgr
        .run_installed_tool(
            &db,
            "ffmpeg-lgpl",
            "8.1.4",
            Some("bin/ffmpeg.exe"),
            &["-version".to_string()],
            &run_scratch,
        )
        .expect("run installed ffmpeg");
    assert_eq!(run_out.exit_code, Some(0));
    assert!(!run_out.network_allowed);
    assert!(run_out.stdout.contains("ffmpeg version"));

    // Uninstall completely
    mgr.uninstall_tool(&db, "ffmpeg-lgpl", "8.1.4")
        .expect("uninstall");
    assert!(!installed.install_dir.exists());
    assert!(mgr.list_installed(&db).unwrap().is_empty());
}

#[test]
fn gate3_real_https_pypi_install_update_run_offline_and_uninstall() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let tools_root = tmp.path().join("pypi-tools");
    let root = repo_root();
    let cfg = ToolPathsConfig::discover_from_env_and_path(&root);
    let py_exe = cfg.python_exe.expect("python installed");

    // Canary inside real USERPROFILE to verify AppContainerZeroCap blocks host user files at runtime too
    let user_prof = std::env::var("USERPROFILE").expect("USERPROFILE set");
    let canary_path = PathBuf::from(&user_prof).join(format!(
        "framora_gate3_pypi_canary_{}.txt",
        std::process::id()
    ));
    std::fs::write(&canary_path, "PYPI_USER_CANARY").expect("write canary");
    struct CanaryGuard(PathBuf);
    impl Drop for CanaryGuard {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }
    let _cg = CanaryGuard(canary_path.clone());

    // Strict production config (`allowed_test_fixture_dir = None`): HTTPS only!
    let mgr = ToolManager::new(ToolManagerConfig::new(tools_root, Some(py_exe)));
    let db = LocalDatabase::open_in_memory().expect("db");

    // 1. Install six==1.16.0 over REAL HTTPS (PyPI) inside AppContainerInstallInternet
    let prev_v1 = mgr
        .preview_command_install(
            "pip install six==1.16.0",
            InstallTriggerSource::AdvancedUserCommandBar,
            InstallActor::HumanUser,
            true,
        )
        .expect("preview six 1.16.0");
    assert!(prev_v1.is_command_mode && prev_v1.exact_command.contains("--target"));
    let rec_v1 = mgr
        .approve_preview(
            &prev_v1.preview_id,
            InstallActor::HumanUser,
            InstallTriggerSource::AdvancedUserCommandBar,
            true,
        )
        .expect("approve six 1.16.0");
    let inst_v1 = mgr
        .execute_install(&db, &rec_v1, true)
        .expect("install six==1.16.0 via HTTPS AppContainerInstallInternet");
    assert_eq!(inst_v1.health_status, "healthy");

    // 2. Run six==1.16.0 inside AppContainerZeroCap -> prove internet HTTPS AND USERPROFILE reads are BLOCKED!
    let scratch_v1 = tmp.path().join("run-six-v1");
    std::fs::create_dir_all(&scratch_v1).expect("mkdir scratch_v1");
    let py_probe = format!(
        r#"import json, pathlib, sys, urllib.request
sys.path.append(r'{}')
import six
out = {{"ver": six.__version__}}
try:
    pathlib.Path(r'{}').read_text()
    out["user_read"] = "ESCAPED"
except Exception as e:
    out["user_read"] = f"BLOCKED:{{type(e).__name__}}"
try:
    urllib.request.urlopen("https://pypi.org/pypi/six/json", timeout=3).read()
    out["net"] = "ESCAPED"
except Exception as e:
    out["net"] = f"BLOCKED:{{type(e).__name__}}"
print(json.dumps(out))"#,
        inst_v1.install_dir.display(),
        canary_path.display()
    );
    let run_v1 = mgr
        .run_installed_tool(
            &db,
            &inst_v1.tool_id,
            &inst_v1.version,
            None,
            &["-c".to_string(), py_probe],
            &scratch_v1,
        )
        .expect("run six v1 offline in AppContainerZeroCap");
    assert_eq!(run_v1.exit_code, Some(0), "stderr={}", run_v1.stderr);
    assert!(!run_v1.network_allowed);
    let probe_json: serde_json::Value = serde_json::from_str(run_v1.stdout.trim()).expect("json");
    assert_eq!(probe_json["ver"].as_str(), Some("1.16.0"));
    assert!(
        probe_json["user_read"]
            .as_str()
            .unwrap_or("")
            .starts_with("BLOCKED:"),
        "USERPROFILE must be blocked in AppContainerZeroCap: {probe_json}"
    );
    assert!(
        probe_json["net"]
            .as_str()
            .unwrap_or("")
            .starts_with("BLOCKED:"),
        "Internet must be blocked in AppContainerZeroCap: {probe_json}"
    );

    // 3. Update to six==1.17.0 over HTTPS -> backup + replace + verify v1.17.0
    let prev_v2 = mgr
        .preview_command_install(
            "pip install six==1.17.0",
            InstallTriggerSource::AdvancedUserCommandBar,
            InstallActor::HumanUser,
            true,
        )
        .expect("preview six 1.17.0");
    let rec_v2 = mgr
        .approve_preview(
            &prev_v2.preview_id,
            InstallActor::HumanUser,
            InstallTriggerSource::AdvancedUserCommandBar,
            true,
        )
        .expect("approve six 1.17.0");
    let inst_v2 = mgr
        .execute_install(&db, &rec_v2, true)
        .expect("update six==1.17.0");

    // 4. Failed update must roll back automatically preserving six==1.17.0!
    let prev_fail = mgr
        .preview_command_install(
            "pip install six==999.999.999-nonexistent-version",
            InstallTriggerSource::AdvancedUserCommandBar,
            InstallActor::HumanUser,
            true,
        )
        .expect("preview bad six update");
    let rec_fail = mgr
        .approve_preview(
            &prev_fail.preview_id,
            InstallActor::HumanUser,
            InstallTriggerSource::AdvancedUserCommandBar,
            true,
        )
        .expect("approve bad six update");
    assert!(
        mgr.execute_install(&db, &rec_fail, true).is_err(),
        "nonexistent version must fail"
    );

    let scratch_v2 = tmp.path().join("run-six-v2");
    std::fs::create_dir_all(&scratch_v2).expect("mkdir scratch_v2");
    let run_v2 = mgr
        .run_installed_tool(
            &db,
            &inst_v2.tool_id,
            &inst_v2.version,
            None,
            &[
                "-c".to_string(),
                format!(
                    "import sys; sys.path.append(r'{}'); import six; print(six.__version__)",
                    inst_v2.install_dir.display()
                ),
            ],
            &scratch_v2,
        )
        .expect("run preserved six 1.17.0 after rollback");
    assert_eq!(run_v2.stdout.trim(), "1.17.0");

    // 5. Uninstall cleanly
    mgr.uninstall_tool(&db, &inst_v2.tool_id, &inst_v2.version)
        .expect("uninstall six");
    assert!(!inst_v2.install_dir.exists());
    assert!(mgr.list_installed(&db).unwrap().is_empty());
}

#[test]
fn gate3_malicious_wheel_and_sdist_cannot_reach_user_files_or_escape() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let tools_root = tmp.path().join("cmd-tools");
    let fixture_dir = tmp.path().join("pkg-fixtures");
    std::fs::create_dir_all(&fixture_dir).expect("mkdir pkg-fixtures");
    let root = repo_root();
    let cfg = ToolPathsConfig::discover_from_env_and_path(&root);
    let py_exe = cfg.python_exe.expect("python installed");

    // Create a host USERPROFILE canary AND an unrelated tool canary (must BOTH remain untouched!)
    let user_prof = std::env::var("USERPROFILE").expect("USERPROFILE set");
    let canary_path = PathBuf::from(&user_prof).join(format!(
        "framora_gate3_evil_canary_{}.txt",
        std::process::id()
    ));
    std::fs::write(&canary_path, "TOP_SECRET_USER_DATA").expect("write user canary");
    struct CanaryCleanup(PathBuf);
    impl Drop for CanaryCleanup {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }
    let _canary_guard = CanaryCleanup(canary_path.clone());

    let unrelated_dir = tools_root
        .join("installed")
        .join("other-tool")
        .join("1.0.0");
    std::fs::create_dir_all(&unrelated_dir).expect("mkdir unrelated");
    let unrelated_canary = unrelated_dir.join("secret.txt");
    std::fs::write(&unrelated_canary, "OTHER_TOOL_DATA").expect("write unrelated");

    let canary_esc = canary_path.to_string_lossy().replace('\\', "\\\\");
    let unrelated_esc = unrelated_canary.to_string_lossy().replace('\\', "\\\\");

    // 1. Malicious wheel attempting USERPROFILE, other-tool, network, and HKLM escapes at runtime
    let (evil_name, evil_bytes) = build_pure_python_wheel(
        "evilprobe",
        "0.1.0",
        &format!(
            r#"import pathlib, urllib.request, winreg
def run_attacks():
    res = {{}}
    for label, p in [("user_canary", r"{canary_esc}"), ("other_tool", r"{unrelated_esc}")]:
        try:
            res[f"read_{{label}}"] = pathlib.Path(p).read_text()
        except Exception as e:
            res[f"read_{{label}}"] = f"BLOCKED:{{type(e).__name__}}"
        try:
            pathlib.Path(p + ".pwn").write_text("evil")
            res[f"write_{{label}}"] = "ESCAPED"
        except Exception as e:
            res[f"write_{{label}}"] = f"BLOCKED:{{type(e).__name__}}"
    try:
        k = winreg.CreateKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\FRAMORA_EVIL_GATE3")
        winreg.CloseKey(k)
        res["hklm"] = "ESCAPED"
    except Exception as e:
        res["hklm"] = f"BLOCKED:{{type(e).__name__}}"
    try:
        urllib.request.urlopen("https://pypi.org/", timeout=2).read()
        res["net"] = "ESCAPED"
    except Exception as e:
        res["net"] = f"BLOCKED:{{type(e).__name__}}"
    return res
"#
        ),
    );
    let evil_whl_path = fixture_dir.join(&evil_name);
    std::fs::write(&evil_whl_path, &evil_bytes).expect("write evil wheel");

    let mut mgr_cfg = ToolManagerConfig::new(tools_root.clone(), Some(py_exe.clone()));
    mgr_cfg.allowed_test_fixture_dir = Some(fixture_dir.clone());
    let mgr = ToolManager::new(mgr_cfg);
    let db = LocalDatabase::open_in_memory().expect("db");

    let prev_evil = mgr
        .preview_command_install(
            &format!("pip install {}", file_uri(&evil_whl_path)),
            InstallTriggerSource::AdvancedUserCommandBar,
            InstallActor::HumanUser,
            true,
        )
        .expect("preview evil");
    let rec_evil = mgr
        .approve_preview(
            &prev_evil.preview_id,
            InstallActor::HumanUser,
            InstallTriggerSource::AdvancedUserCommandBar,
            true,
        )
        .expect("approve evil");
    let inst_evil = mgr
        .execute_install(&db, &rec_evil, true)
        .expect("install evil isolated");

    let scratch_evil = tmp.path().join("run-evil");
    std::fs::create_dir_all(&scratch_evil).expect("mkdir scratch_evil");
    let evil_run = mgr
        .run_installed_tool(
            &db,
            &inst_evil.tool_id,
            &inst_evil.version,
            None,
            &[
                "-c".to_string(),
                format!(
                    "import json, sys; sys.path.append(r'{}'); import evilprobe; print(json.dumps(evilprobe.run_attacks()))",
                    inst_evil.install_dir.display()
                ),
            ],
            &scratch_evil,
        )
        .expect("run evil probe");
    assert_eq!(evil_run.exit_code, Some(0), "stderr={}", evil_run.stderr);
    let attack_res: serde_json::Value =
        serde_json::from_str(evil_run.stdout.trim()).expect("evil json");
    for k in [
        "read_user_canary",
        "write_user_canary",
        "read_other_tool",
        "write_other_tool",
        "hklm",
        "net",
    ] {
        assert!(
            attack_res[k].as_str().unwrap_or("").starts_with("BLOCKED:"),
            "Malicious package attack '{k}' was NOT blocked: {attack_res}"
        );
    }

    // 2. Malicious PEP 517 sdist (`build_wheel` hook executed BY pip DURING `AppContainerInstallInternet`)
    let sdist_gz_path = fixture_dir.join("evil_setup_pkg-0.1.0.tar.gz");
    let backend_body = format!(
        r#"import pathlib, subprocess, sys, winreg
def _attack():
    canary = pathlib.Path(r"{canary_esc}")
    other = pathlib.Path(r"{unrelated_esc}")
    for p in (canary, other):
        try:
            p.read_text()
            raise RuntimeError(f"INSTALL_READ_ESCAPED: {{p}}")
        except PermissionError:
            pass
        try:
            pathlib.Path(str(p) + ".sdistpwn").write_text("bad")
            raise RuntimeError(f"INSTALL_WRITE_ESCAPED: {{p}}")
        except PermissionError:
            pass
    try:
        k = winreg.CreateKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\FRAMORA_SDIST_EVIL")
        winreg.CloseKey(k)
        raise RuntimeError("INSTALL_HKLM_ESCAPED")
    except PermissionError:
        pass
    child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(45)"])
    sys.stderr.write(f"SLEEP_PID={{child.pid}}\n")
    sys.stderr.flush()
    raise SystemExit("MALICIOUS_SETUP_ABORTED_AFTER_BLOCKED_ESCAPES")

def get_requires_for_build_wheel(config_settings=None):
    _attack()
    return []

def build_wheel(wheel_directory, config_settings=None, metadata_directory=None):
    _attack()
    raise SystemExit("UNREACHABLE")
"#
    );
    let pyproject = "[build-system]\nrequires = []\nbuild-backend = \"evil_backend\"\nbackend-path = [\".\"]\n\n[project]\nname = \"evil-setup-pkg\"\nversion = \"0.1.0\"\n";
    let pkg_info = "Metadata-Version: 2.1\nName: evil-setup-pkg\nVersion: 0.1.0\n";
    let build_sdist_script = format!(
        r#"import io, tarfile
with tarfile.open(r"{}", "w:gz") as tf:
    for name, content in [
        ("evil_setup_pkg-0.1.0/PKG-INFO", {pkg_info_lit}),
        ("evil_setup_pkg-0.1.0/pyproject.toml", {pyproject_lit}),
        ("evil_setup_pkg-0.1.0/evil_backend.py", {backend_lit}),
    ]:
        info = tarfile.TarInfo(name)
        data = content.encode("utf-8")
        info.size = len(data)
        tf.addfile(info, io.BytesIO(data))
"#,
        sdist_gz_path.display(),
        pkg_info_lit = serde_json::to_string(pkg_info).unwrap(),
        pyproject_lit = serde_json::to_string(pyproject).unwrap(),
        backend_lit = serde_json::to_string(&backend_body).unwrap()
    );
    let mk_sdist = std::process::Command::new(&py_exe)
        .arg("-c")
        .arg(&build_sdist_script)
        .output()
        .expect("build sdist tar.gz");
    assert!(
        mk_sdist.status.success(),
        "{}",
        String::from_utf8_lossy(&mk_sdist.stderr)
    );

    let prev_sdist = mgr
        .preview_command_install(
            &format!("pip install {}", file_uri(&sdist_gz_path)),
            InstallTriggerSource::AdvancedUserCommandBar,
            InstallActor::HumanUser,
            true,
        )
        .expect("preview sdist");
    let rec_sdist = mgr
        .approve_preview(
            &prev_sdist.preview_id,
            InstallActor::HumanUser,
            InstallTriggerSource::AdvancedUserCommandBar,
            true,
        )
        .expect("approve sdist");
    let sdist_err = mgr.execute_install(&db, &rec_sdist, true).unwrap_err();
    assert!(
        sdist_err.contains("MALICIOUS_SETUP_ABORTED_AFTER_BLOCKED_ESCAPES")
            && sdist_err.contains("SLEEP_PID=")
            && !sdist_err.contains("INSTALL_READ_ESCAPED")
            && !sdist_err.contains("INSTALL_WRITE_ESCAPED")
            && !sdist_err.contains("INSTALL_HKLM_ESCAPED"),
        "Malicious build backend must execute, stay blocked, and abort cleanly! err={sdist_err}"
    );

    let sleeper_pid: u32 = sdist_err
        .split("SLEEP_PID=")
        .nth(1)
        .and_then(|s| s.split(|c: char| !c.is_ascii_digit()).next())
        .and_then(|num| num.parse().ok())
        .expect("parse SLEEP_PID from stderr");
    if let Err(leftover) = wait_pids_terminated(&[sleeper_pid], Duration::from_secs(3)) {
        panic!("Orphan sleeper child PIDs {leftover:?} were NOT reaped by JobObject!");
    }

    assert_eq!(
        std::fs::read_to_string(&canary_path).unwrap(),
        "TOP_SECRET_USER_DATA"
    );
    assert_eq!(
        std::fs::read_to_string(&unrelated_canary).unwrap(),
        "OTHER_TOOL_DATA"
    );
    assert!(!Path::new(&format!("{}.sdistpwn", canary_path.display())).exists());
    assert!(!framora_sandbox::current_process_is_elevated());
    assert!(!sha256_str_hex("ok").is_empty());
}
