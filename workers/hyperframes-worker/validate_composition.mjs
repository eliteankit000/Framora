/**
 * Static validator for AI-authored HyperFrames-format HTML/CSS/JS compositions.
 * Runs BEFORE any preview or headless Chromium render.
 * NOTE: Static checks are defense-in-depth; Chromium request interception + OS sandbox are the true boundary.
 */

const FORBIDDEN_PATTERNS = [
  { id: 'external_script_src', re: /<script[^>]+src\s*=\s*["']?(?:https?:|\/\/)/i, reason: 'External script URLs are prohibited.' },
  { id: 'external_css_url', re: /url\s*\(\s*["']?(?:https?:|\/\/)/i, reason: 'External CSS resource URLs are prohibited.' },
  { id: 'external_link_href', re: /<link[^>]+href\s*=\s*["']?(?:https?:|\/\/)/i, reason: 'External stylesheet/link URLs are prohibited.' },
  { id: 'fetch_call', re: /\bfetch\s*\(/, reason: 'Network fetch() is prohibited inside compositions.' },
  { id: 'xhr_call', re: /\bXMLHttpRequest\b/, reason: 'XMLHttpRequest is prohibited inside compositions.' },
  { id: 'websocket_call', re: /\bWebSocket\b/, reason: 'WebSocket is prohibited inside compositions.' },
  { id: 'eventsource_call', re: /\bEventSource\b/, reason: 'EventSource is prohibited inside compositions.' },
  { id: 'dynamic_eval', re: /\beval\s*\(/, reason: 'Dynamic eval() is prohibited.' },
  { id: 'dynamic_function', re: /\bnew\s+Function\s*\(/, reason: 'Dynamic Function() constructor is prohibited.' },
  { id: 'dynamic_import', re: /\bimport\s*\(/, reason: 'Dynamic import() is prohibited.' },
  { id: 'node_require', re: /\brequire\s*\(/, reason: 'Node require() is prohibited.' },
  { id: 'child_process', re: /\bchild_process\b/, reason: 'Subprocess execution is prohibited.' },
  { id: 'tauri_ipc_access', re: /__TAURI|window\.__TAURI_INTERNALS__/, reason: 'Tauri IPC access from compositions is prohibited.' },
  { id: 'storage_or_cookie', re: /\b(?:document\.cookie|localStorage|sessionStorage|indexedDB)\b/, reason: 'Browser storage/cookie access is prohibited.' },
  { id: 'inline_event_handler', re: /\bon(?:error|load|click|mouseover)\s*=/i, reason: 'Inline DOM event handler attributes are prohibited.' },
  { id: 'while_true', re: /\bwhile\s*\(\s*(?:true|1)\s*\)/, reason: 'Unbounded while(true) loop rejected.' },
  { id: 'iframe_embed', re: /<iframe\b/i, reason: 'Embedded iframes are prohibited inside compositions.' },
];

export function validateHyperFramesComposition(htmlSource) {
  const issues = [];
  if (typeof htmlSource !== 'string' || htmlSource.trim().length === 0) {
    return { valid: false, issues: [{ id: 'empty', reason: 'Composition HTML is empty.' }] };
  }
  if (htmlSource.length > 512 * 1024) {
    return { valid: false, issues: [{ id: 'too_large', reason: 'Composition HTML exceeds 512 KiB limit.' }] };
  }

  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.re.test(htmlSource)) {
      issues.push({ id: rule.id, reason: rule.reason });
    }
  }

  const hasCompositionRoot = /data-composition-id\s*=\s*["'][^"']+["']/i.test(htmlSource);
  if (!hasCompositionRoot) {
    issues.push({ id: 'missing_composition_id', reason: 'Root element must declare data-composition-id.' });
  }
  const hasDuration = /data-duration\s*=\s*["']?\d+(?:\.\d+)?["']?/i.test(htmlSource);
  if (!hasDuration) {
    issues.push({ id: 'missing_duration', reason: 'Root element must declare numeric data-duration (seconds).' });
  }
  const hasSeekHook = /__HF_SEEK_TO__/.test(htmlSource);
  if (!hasSeekHook) {
    issues.push({ id: 'missing_seek_hook', reason: 'Composition must register deterministic window.__HF_SEEK_TO__(timeSec).' });
  }

  return { valid: issues.length === 0, issues };
}
