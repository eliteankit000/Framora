//! Single-purpose CLI entrypoint for `framora-netguard.exe`.
//! Accepts strictly fixed flags (no arbitrary commands, no shell execution).
//!
//! SAFETY: NEVER run `--install`, `--uninstall`, or `--run-service` on the developer laptop.
//! Install and test ONLY inside the disposable VirtualBox Windows 11 trial VM.
//!
//! STATUS: COMPILE-UNVERIFIED (pending VS Build Tools + Win11 SDK + Rust 1.92.0).

#[cfg(not(windows))]
fn main() {
    eprintln!("framora-netguard is Windows-only");
    std::process::exit(2);
}

#[cfg(windows)]
fn main() {
    use framora_netguard::{pipe_server, NetGuardClient};
    use std::path::PathBuf;

    let args: Vec<String> = std::env::args().collect();
    let res = match args.get(1).map(String::as_str) {
        Some("--status") if args.len() == 2 => match NetGuardClient::status() {
            Ok(resp) => {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&resp).unwrap_or_default()
                );
                Ok(())
            }
            Err(e) => Err(e),
        },
        Some("--run-service") if args.len() == 2 => pipe_server::run_windows_service(),
        Some("--install") => {
            if args.get(2).map(String::as_str) != Some("--allowed-root") || args.len() < 4 {
                eprintln!(
                    "Usage: framora-netguard --install --allowed-root <abs-ntfs-dir> [--allow-test-probe]"
                );
                std::process::exit(2);
            }
            let root = PathBuf::from(&args[3]);
            let allow_probe = match args.get(4).map(String::as_str) {
                None => false,
                Some("--allow-test-probe") if args.len() == 5 => true,
                _ => {
                    eprintln!("Unsupported extra arguments rejected");
                    std::process::exit(2);
                }
            };
            pipe_server::install_service(&root, allow_probe)
        }
        Some("--uninstall") if args.len() == 2 => pipe_server::uninstall_service(),
        _ => {
            eprintln!("Usage:");
            eprintln!("  framora-netguard --status");
            eprintln!(
                "  framora-netguard --install --allowed-root <abs-ntfs-dir> [--allow-test-probe]"
            );
            eprintln!("  framora-netguard --uninstall");
            eprintln!("  framora-netguard --run-service");
            std::process::exit(2);
        }
    };

    if let Err(err) = res {
        eprintln!("{err}");
        std::process::exit(1);
    }
}
