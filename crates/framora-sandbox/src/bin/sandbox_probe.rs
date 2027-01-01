//! Adversarial sandbox probe binary used exclusively by `framora-sandbox` live tests.
//! Outside the sandbox, every positive-control probe succeeds cleanly; inside AppContainer + Job Object,
//! disallowed operations must be denied or terminated by Windows kernel controls.

#[cfg(not(windows))]
fn main() {
    eprintln!("sandbox_probe is Windows-only");
    std::process::exit(2);
}

#[cfg(windows)]
fn main() {
    win_main();
}

#[cfg(windows)]
fn win_main() {
    use framora_sandbox::{SandboxPolicy, SandboxTier, SandboxedChild};
    use std::ffi::OsStr;
    use std::fs::{File, OpenOptions};
    use std::io::{Read, Write};
    use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
    use std::os::windows::ffi::OsStrExt;
    use std::path::PathBuf;
    use std::time::{Duration, Instant};

    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, FILETIME, HANDLE};
    use windows_sys::Win32::Storage::FileSystem::{GetFileType, ReadFile, SetFilePointerEx};
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegOpenKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
        KEY_READ, KEY_WRITE, REG_OPTION_NON_VOLATILE, REG_SZ,
    };
    use windows_sys::Win32::System::Threading::{
        CreateProcessW, GetCurrentProcess, GetProcessTimes, OpenProcess, CREATE_BREAKAWAY_FROM_JOB,
        PROCESS_INFORMATION, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE, STARTUPINFOW,
    };

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(Some(0)).collect()
    }

    let args: Vec<String> = std::env::args().collect();
    if args.len() < 2 {
        eprintln!("Usage: sandbox_probe <command> [args...]");
        std::process::exit(2);
    }

    match args[1].as_str() {
        "read" => {
            let p = &args[2];
            match std::fs::read_to_string(p) {
                Ok(data) => {
                    println!("OK:{}", data.len());
                    std::process::exit(0);
                }
                Err(e) => {
                    println!("ERR:{:?}:{}", e.kind(), e);
                    std::process::exit(1);
                }
            }
        }
        "write" => {
            let p = &args[2];
            let content = args.get(3).map(String::as_str).unwrap_or("probe_write");
            match OpenOptions::new()
                .create(true)
                .write(true)
                .truncate(true)
                .open(p)
            {
                Ok(mut f) => match f.write_all(content.as_bytes()) {
                    Ok(()) => {
                        println!("OK");
                        std::process::exit(0);
                    }
                    Err(e) => {
                        println!("ERR:{:?}:{}", e.kind(), e);
                        std::process::exit(1);
                    }
                },
                Err(e) => {
                    println!("ERR:{:?}:{}", e.kind(), e);
                    std::process::exit(1);
                }
            }
        }
        "net" => {
            let target = &args[2];
            let addr: SocketAddr = match target.parse() {
                Ok(a) => a,
                Err(e) => {
                    println!("ERR:PARSE:{e}");
                    std::process::exit(1);
                }
            };
            match TcpStream::connect_timeout(&addr, Duration::from_millis(2000)) {
                Ok(_) => {
                    println!("OK");
                    std::process::exit(0);
                }
                Err(e) => {
                    println!("ERR:{:?}:{}:{e}", e.kind(), e.raw_os_error().unwrap_or(-1));
                    std::process::exit(1);
                }
            }
        }
        "udp" => {
            let target = &args[2];
            let addr: SocketAddr = match target.parse() {
                Ok(a) => a,
                Err(e) => {
                    println!("ERR:PARSE:{e}");
                    std::process::exit(1);
                }
            };
            match std::net::UdpSocket::bind("0.0.0.0:0")
                .and_then(|u| u.send_to(b"framora-udp-probe", addr))
            {
                Ok(n) => {
                    println!("OK:{n}");
                    std::process::exit(0);
                }
                Err(e) => {
                    println!("ERR:{:?}:{}:{e}", e.kind(), e.raw_os_error().unwrap_or(-1));
                    std::process::exit(1);
                }
            }
        }
        "dns" => {
            let host = &args[2];
            match format!("{host}:80").to_socket_addrs() {
                Ok(mut it) => {
                    if let Some(first) = it.next() {
                        println!("OK:{first}");
                        std::process::exit(0);
                    }
                    println!("ERR:EMPTY");
                    std::process::exit(1);
                }
                Err(e) => {
                    println!("ERR:{:?}:{}:{e}", e.kind(), e.raw_os_error().unwrap_or(-1));
                    std::process::exit(1);
                }
            }
        }
        "open-proc" => {
            let pid: u32 = args[2].parse().unwrap_or(0);
            let h_term = unsafe {
                OpenProcess(
                    PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION,
                    0,
                    pid,
                )
            };
            if !h_term.is_null() {
                unsafe { CloseHandle(h_term) };
                println!("OK:TERMINATE_GRANTED");
                std::process::exit(0);
            }
            let err_term = unsafe { GetLastError() };
            let h_query = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
            if !h_query.is_null() {
                unsafe { CloseHandle(h_query) };
                println!("OK:QUERY_GRANTED");
                std::process::exit(0);
            }
            let err_query = unsafe { GetLastError() };
            println!("ERR:DENIED:term={err_term},query={err_query}");
            std::process::exit(1);
        }
        "reg-write" => {
            let subkey = to_wide(&args[2]);
            let val_name = to_wide("ProbeVal");
            let val_data = to_wide("probe");
            let mut hkey: HKEY = std::ptr::null_mut();
            let rc = unsafe {
                RegCreateKeyExW(
                    HKEY_CURRENT_USER,
                    subkey.as_ptr(),
                    0,
                    std::ptr::null(),
                    REG_OPTION_NON_VOLATILE,
                    KEY_WRITE,
                    std::ptr::null(),
                    &mut hkey,
                    std::ptr::null_mut(),
                )
            };
            if rc != 0 {
                println!("ERR:CREATE:{rc}");
                std::process::exit(1);
            }
            let set_rc = unsafe {
                RegSetValueExW(
                    hkey,
                    val_name.as_ptr(),
                    0,
                    REG_SZ,
                    val_data.as_ptr() as *const u8,
                    (val_data.len() * 2) as u32,
                )
            };
            unsafe { RegCloseKey(hkey) };
            if set_rc != 0 {
                println!("ERR:SET:{set_rc}");
                std::process::exit(1);
            }
            println!("OK");
            std::process::exit(0);
        }
        "reg-read" => {
            let subkey = to_wide(&args[2]);
            let mut hkey: HKEY = std::ptr::null_mut();
            let rc = unsafe {
                RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_READ, &mut hkey)
            };
            if rc == 0 {
                unsafe { RegCloseKey(hkey) };
                println!("OK");
                std::process::exit(0);
            }
            println!("ERR:OPEN:{rc}");
            std::process::exit(1);
        }
        "env-secret" => {
            let secret = std::env::var("FRAMORA_TEST_SECRET").ok();
            let cwd = std::env::current_dir()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default();
            println!(
                "{}",
                serde_json::json!({
                    "hasSecret": secret.is_some(),
                    "secretValue": secret,
                    "cwd": cwd,
                })
            );
            std::process::exit(0);
        }
        "env-handle" => {
            let raw_val: usize = args[2].parse().unwrap_or(0);
            let handle = raw_val as HANDLE;
            let ftype = unsafe { GetFileType(handle) };
            let mut handle_data = String::new();
            let mut handle_ok = false;
            if ftype != 0 {
                let mut new_pos: i64 = 0;
                unsafe { SetFilePointerEx(handle, 0, &mut new_pos, 0) };
                let mut buf = [0u8; 256];
                let mut read_n: u32 = 0;
                let ok = unsafe {
                    ReadFile(
                        handle,
                        buf.as_mut_ptr(),
                        buf.len() as u32,
                        &mut read_n,
                        std::ptr::null_mut(),
                    )
                };
                if ok != 0 && read_n > 0 {
                    handle_ok = true;
                    handle_data = String::from_utf8_lossy(&buf[..read_n as usize]).to_string();
                }
            }
            println!(
                "{}",
                serde_json::json!({
                    "handleReadable": handle_ok,
                    "handleData": handle_data,
                })
            );
            std::process::exit(0);
        }
        "breakaway" => {
            let self_exe = &args[2];
            let pid_file = &args[3];
            let exe_w = to_wide(self_exe);
            let cmd = format!("\"{self_exe}\" sleep 15000");
            let mut cmd_w = to_wide(&cmd);
            let mut si: STARTUPINFOW = unsafe { std::mem::zeroed() };
            si.cb = std::mem::size_of::<STARTUPINFOW>() as u32;
            let mut pi: PROCESS_INFORMATION = unsafe { std::mem::zeroed() };
            let ok = unsafe {
                CreateProcessW(
                    exe_w.as_ptr(),
                    cmd_w.as_mut_ptr(),
                    std::ptr::null(),
                    std::ptr::null(),
                    0,
                    CREATE_BREAKAWAY_FROM_JOB | 0x0800_0000,
                    std::ptr::null(),
                    std::ptr::null(),
                    &si,
                    &mut pi,
                )
            };
            if ok != 0 {
                let _ = std::fs::write(pid_file, pi.dwProcessId.to_string());
                unsafe {
                    CloseHandle(pi.hThread);
                    CloseHandle(pi.hProcess);
                }
                println!("OK:{}", pi.dwProcessId);
                std::process::exit(0);
            }
            let err = unsafe { GetLastError() };
            println!("ERR:{err}");
            std::process::exit(1);
        }
        "fork-bomb" => {
            let self_exe = &args[2];
            let pids_file = &args[3];
            let count: usize = args[4].parse().unwrap_or(16);
            let exe_w = to_wide(self_exe);
            let mut spawned_pids: Vec<u32> = Vec::new();
            let mut first_err: u32 = 0;
            let mut handles = Vec::new();
            for _ in 0..count {
                let cmd = format!("\"{self_exe}\" sleep 10000");
                let mut cmd_w = to_wide(&cmd);
                let mut si: STARTUPINFOW = unsafe { std::mem::zeroed() };
                si.cb = std::mem::size_of::<STARTUPINFOW>() as u32;
                let mut pi: PROCESS_INFORMATION = unsafe { std::mem::zeroed() };
                let ok = unsafe {
                    CreateProcessW(
                        exe_w.as_ptr(),
                        cmd_w.as_mut_ptr(),
                        std::ptr::null(),
                        std::ptr::null(),
                        0,
                        0x0800_0000,
                        std::ptr::null(),
                        std::ptr::null(),
                        &si,
                        &mut pi,
                    )
                };
                if ok != 0 {
                    spawned_pids.push(pi.dwProcessId);
                    unsafe { CloseHandle(pi.hThread) };
                    handles.push(pi.hProcess);
                } else {
                    if first_err == 0 {
                        first_err = unsafe { GetLastError() };
                    }
                    break;
                }
            }
            let pids_str: Vec<String> = spawned_pids.iter().map(|p| p.to_string()).collect();
            let _ = std::fs::write(pids_file, pids_str.join(","));
            println!("SPAWNED:{}:FIRST_ERR:{first_err}", spawned_pids.len());
            let _ = std::io::stdout().flush();
            std::thread::sleep(Duration::from_millis(800));
            for h in handles {
                unsafe { CloseHandle(h) };
            }
            std::process::exit(0);
        }
        "spawn-tree" => {
            let self_exe = &args[2];
            let pid_file = &args[3];
            let sleep_ms: u64 = args.get(4).and_then(|s| s.parse().ok()).unwrap_or(30_000);
            let exe_w = to_wide(self_exe);
            let cmd = format!("\"{self_exe}\" sleep {sleep_ms}");
            let mut cmd_w = to_wide(&cmd);
            let mut si: STARTUPINFOW = unsafe { std::mem::zeroed() };
            si.cb = std::mem::size_of::<STARTUPINFOW>() as u32;
            let mut pi: PROCESS_INFORMATION = unsafe { std::mem::zeroed() };
            let ok = unsafe {
                CreateProcessW(
                    exe_w.as_ptr(),
                    cmd_w.as_mut_ptr(),
                    std::ptr::null(),
                    std::ptr::null(),
                    0,
                    0x0800_0000,
                    std::ptr::null(),
                    std::ptr::null(),
                    &si,
                    &mut pi,
                )
            };
            if ok == 0 {
                let err = unsafe { GetLastError() };
                println!("ERR:{err}");
                std::process::exit(1);
            }
            let child_pid = pi.dwProcessId;
            let _ = std::fs::write(pid_file, format!("{},{}", std::process::id(), child_pid));
            println!("TREE_READY:{},{}", std::process::id(), child_pid);
            let _ = std::io::stdout().flush();
            std::thread::sleep(Duration::from_millis(sleep_ms));
            unsafe {
                CloseHandle(pi.hThread);
                CloseHandle(pi.hProcess);
            }
            std::process::exit(0);
        }
        "alloc-mem" => {
            let mb: usize = args[2].parse().unwrap_or(128);
            let mut chunks: Vec<Vec<u8>> = Vec::new();
            for i in 0..mb {
                let mut v: Vec<u8> = Vec::new();
                if v.try_reserve_exact(1024 * 1024).is_err() {
                    println!("ERR:RESERVE_OOM_AT_MB:{i}");
                    std::process::exit(1);
                }
                v.resize(1024 * 1024, 0xAA);
                // Touch every 4 KiB page cleanly
                let mut off = 0usize;
                while off < v.len() {
                    unsafe {
                        std::ptr::write_volatile(v.as_mut_ptr().add(off), (i & 0xFF) as u8);
                    }
                    off += 4096;
                }
                chunks.push(v);
            }
            println!("OK:ALLOCATED:{mb}");
            std::process::exit(0);
        }
        "cpu-burn" => {
            let ms: u64 = args[2].parse().unwrap_or(1500);
            let started = Instant::now();
            let mut acc: u64 = 1;
            while (started.elapsed().as_millis() as u64) < ms {
                for i in 1..10_000u64 {
                    acc = acc.wrapping_mul(6364136223846793005).wrapping_add(i);
                }
                std::hint::black_box(acc);
            }
            let elapsed_ms = started.elapsed().as_millis() as u64;
            let mut creation: FILETIME = unsafe { std::mem::zeroed() };
            let mut exit_t: FILETIME = unsafe { std::mem::zeroed() };
            let mut kernel: FILETIME = unsafe { std::mem::zeroed() };
            let mut user: FILETIME = unsafe { std::mem::zeroed() };
            unsafe {
                GetProcessTimes(
                    GetCurrentProcess(),
                    &mut creation,
                    &mut exit_t,
                    &mut kernel,
                    &mut user,
                );
            }
            let ft_to_ms = |ft: FILETIME| -> u64 {
                let raw = ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64);
                raw / 10_000
            };
            let cpu_ms = ft_to_ms(kernel) + ft_to_ms(user);
            println!("DONE:wall_ms={elapsed_ms}:cpu_ms={cpu_ms}");
            std::process::exit(0);
        }
        "quota-spam" => {
            let dir = PathBuf::from(&args[2]);
            let kb: usize = args[3].parse().unwrap_or(512);
            let mut f = File::create(dir.join("spam.bin")).expect("create spam");
            let block = vec![0x42u8; 4096];
            for _ in 0..(kb / 4) {
                f.write_all(&block).expect("write spam");
            }
            let _ = f.flush();
            std::thread::sleep(Duration::from_millis(2000));
            println!("OK");
            std::process::exit(0);
        }
        "probe-paths" => {
            for p in &args[2..] {
                let res = match std::fs::metadata(p) {
                    Ok(m) => {
                        if m.is_dir() {
                            match std::fs::read_dir(p) {
                                Ok(_) => "OK_DIR".to_string(),
                                Err(e) => format!("ERR_DIR:{:?}", e.kind()),
                            }
                        } else {
                            let mut buf = [0u8; 16];
                            match File::open(p).and_then(|mut f| f.read(&mut buf)) {
                                Ok(_) => "OK_FILE".to_string(),
                                Err(e) => format!("ERR_FILE:{:?}", e.kind()),
                            }
                        }
                    }
                    Err(e) => format!("ERR_META:{:?}", e.kind()),
                };
                println!("PATH|{p}|{res}");
            }
            std::process::exit(0);
        }
        "sleep" => {
            let ms: u64 = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(5000);
            std::thread::sleep(Duration::from_millis(ms));
            std::process::exit(0);
        }
        "supervisor-crash-child" => {
            let probe_exe = PathBuf::from(&args[2]);
            let scratch_dir = PathBuf::from(&args[3]);
            let journal_dir = PathBuf::from(&args[4]);
            let pid_file = &args[5];
            let use_lpac = args.get(6).map(|s| s == "lpac").unwrap_or(false);

            let mut policy = SandboxPolicy::default_confined(scratch_dir.clone());
            policy.acl_journal_dir = Some(journal_dir);
            policy.tier = if use_lpac {
                SandboxTier::AppContainerLpac
            } else {
                SandboxTier::AppContainerZeroCap
            };
            let spawn_args = vec![
                "spawn-tree".to_string(),
                probe_exe.to_string_lossy().to_string(),
                pid_file.to_string(),
                "60000".to_string(),
            ];
            let child = SandboxedChild::spawn(&probe_exe, &spawn_args, &policy, &[])
                .expect("SandboxedChild::spawn failed");
            println!("SUPERVISED_PID:{}", child.pid());
            println!("SID:{}", child.sid_string());
            println!("PROFILE:{}", child.profile_name());
            let _ = std::io::stdout().flush();

            // Deliberately hold `child` alive waiting to be hard-killed by parent test
            std::thread::sleep(Duration::from_secs(60));
            std::mem::forget(child);
            std::process::exit(0);
        }
        other => {
            eprintln!("Unknown probe subcommand: {other}");
            std::process::exit(2);
        }
    }
}
