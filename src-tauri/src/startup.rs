use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupMetricsSnapshot {
    pub process_start_unix_ms: u64,
    pub cold_webview_profile: bool,
    pub migration_done_ms: Option<u64>,
    pub db_ready_ms: Option<u64>,
    pub backend_ready_ms: Option<u64>,
    pub setup_enter_ms: Option<u64>,
    pub shell_initialized_ms: Option<u64>,
    pub page_load_started_ms: Option<u64>,
    pub page_load_finished_ms: Option<u64>,
    pub frontend_report_received_ms: Option<u64>,
    pub webview_dom_ready_rel_ms: Option<u64>,
    pub frontend_first_paint_rel_ms: Option<u64>,
    pub workspace_interactive_rel_ms: Option<u64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrontendStartupReport {
    pub dom_ready_rel_ms: Option<f64>,
    pub first_paint_rel_ms: Option<f64>,
    pub workspace_interactive_rel_ms: Option<f64>,
}

pub struct StartupTracker {
    started_at: Instant,
    metrics: Mutex<StartupMetricsSnapshot>,
}

fn clamp_ms_opt(raw: Option<f64>) -> Option<u64> {
    raw.filter(|v| v.is_finite() && *v >= 0.0 && *v <= 3_600_000.0)
        .map(|v| v.round() as u64)
}

impl StartupTracker {
    pub fn new(cold_webview_profile: bool) -> Self {
        let now_unix_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        Self {
            started_at: Instant::now(),
            metrics: Mutex::new(StartupMetricsSnapshot {
                process_start_unix_ms: now_unix_ms,
                cold_webview_profile,
                migration_done_ms: None,
                db_ready_ms: None,
                backend_ready_ms: None,
                setup_enter_ms: None,
                shell_initialized_ms: None,
                page_load_started_ms: None,
                page_load_finished_ms: None,
                frontend_report_received_ms: None,
                webview_dom_ready_rel_ms: None,
                frontend_first_paint_rel_ms: None,
                workspace_interactive_rel_ms: None,
            }),
        }
    }

    pub fn elapsed_ms(&self) -> u64 {
        self.started_at.elapsed().as_millis() as u64
    }

    pub fn mark_migration_done(&self) {
        let ms = self.elapsed_ms();
        if let Ok(mut g) = self.metrics.lock() {
            g.migration_done_ms = Some(ms);
        }
    }

    pub fn mark_db_ready(&self) {
        let ms = self.elapsed_ms();
        if let Ok(mut g) = self.metrics.lock() {
            g.db_ready_ms = Some(ms);
        }
    }

    pub fn mark_backend_ready(&self) {
        let ms = self.elapsed_ms();
        if let Ok(mut g) = self.metrics.lock() {
            g.backend_ready_ms = Some(ms);
        }
    }

    pub fn mark_setup_enter(&self) {
        let ms = self.elapsed_ms();
        if let Ok(mut g) = self.metrics.lock() {
            g.setup_enter_ms = Some(ms);
        }
    }

    pub fn mark_shell_initialized(&self) {
        let ms = self.elapsed_ms();
        if let Ok(mut g) = self.metrics.lock() {
            g.shell_initialized_ms = Some(ms);
        }
    }

    pub fn mark_page_load_started(&self) {
        let ms = self.elapsed_ms();
        if let Ok(mut g) = self.metrics.lock() {
            if g.page_load_started_ms.is_none() {
                g.page_load_started_ms = Some(ms);
            }
        }
    }

    pub fn mark_page_load_finished(&self) {
        let ms = self.elapsed_ms();
        if let Ok(mut g) = self.metrics.lock() {
            if g.page_load_finished_ms.is_none() {
                g.page_load_finished_ms = Some(ms);
            }
        }
    }

    pub fn record_frontend_report(&self, rep: &FrontendStartupReport) -> StartupMetricsSnapshot {
        let ms = self.elapsed_ms();
        if let Ok(mut g) = self.metrics.lock() {
            if g.frontend_report_received_ms.is_none() {
                g.frontend_report_received_ms = Some(ms);
            }
            if g.webview_dom_ready_rel_ms.is_none() {
                g.webview_dom_ready_rel_ms = clamp_ms_opt(rep.dom_ready_rel_ms);
            }
            if g.frontend_first_paint_rel_ms.is_none() {
                g.frontend_first_paint_rel_ms = clamp_ms_opt(rep.first_paint_rel_ms);
            }
            if g.workspace_interactive_rel_ms.is_none() {
                g.workspace_interactive_rel_ms = clamp_ms_opt(rep.workspace_interactive_rel_ms);
            }
            return g.clone();
        }
        self.snapshot()
    }

    pub fn snapshot(&self) -> StartupMetricsSnapshot {
        self.metrics
            .lock()
            .map(|g| g.clone())
            .unwrap_or(StartupMetricsSnapshot {
                process_start_unix_ms: 0,
                cold_webview_profile: false,
                migration_done_ms: None,
                db_ready_ms: None,
                backend_ready_ms: None,
                setup_enter_ms: None,
                shell_initialized_ms: None,
                page_load_started_ms: None,
                page_load_finished_ms: None,
                frontend_report_received_ms: None,
                webview_dom_ready_rel_ms: None,
                frontend_first_paint_rel_ms: None,
                workspace_interactive_rel_ms: None,
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_monotonic_milestones_and_clamps_invalid_frontend_values() {
        let tracker = StartupTracker::new(true);
        tracker.mark_migration_done();
        tracker.mark_db_ready();
        tracker.mark_backend_ready();
        tracker.mark_setup_enter();
        tracker.mark_shell_initialized();
        tracker.mark_page_load_started();
        tracker.mark_page_load_finished();

        let snap = tracker.record_frontend_report(&FrontendStartupReport {
            dom_ready_rel_ms: Some(18.4),
            first_paint_rel_ms: Some(-5.0),
            workspace_interactive_rel_ms: Some(124.7),
        });
        assert!(snap.cold_webview_profile);
        assert!(snap.shell_initialized_ms >= snap.migration_done_ms);
        assert!(snap.page_load_finished_ms >= snap.page_load_started_ms);
        assert_eq!(snap.webview_dom_ready_rel_ms, Some(18));
        assert_eq!(snap.frontend_first_paint_rel_ms, None);
        assert_eq!(snap.workspace_interactive_rel_ms, Some(125));
    }
}
