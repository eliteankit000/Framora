import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

/**
 * Validates URLs emitted in markdown links.
 * Allows only http:, https:, mailto:, and same-origin relative paths starting with '/'.
 * Rejects javascript:, data:, vbscript:, file:, protocol-relative //, etc.
 */
export function validateSafeMarkdownUrl(rawUrl: string): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

const CodeFenceBlock: React.FC<{ language: string; code: string }> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    try {
      void navigator.clipboard?.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  return (
    <div className="my-3 rounded-[var(--radius-md,12px)] border border-[var(--cc-border)] bg-[var(--cc-code-bg)] overflow-hidden">
      <div className="px-3 py-1.5 flex items-center justify-between border-b border-[var(--cc-border)] bg-[var(--cc-card)]/70 text-[11px] font-mono text-[var(--cc-muted)]">
        <span className="truncate">{language || 'text'}</span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label="Copy code block"
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[var(--radius-xs,6px)] hover:text-[var(--cc-text)] hover:bg-[var(--cc-card-hover)] transition-colors cursor-pointer"
        >
          {copied ? (
            <>
              <Check size={12} className="text-emerald-400" aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy size={12} aria-hidden="true" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3 overflow-x-auto claude-scroll text-[12.5px] font-mono leading-relaxed text-[var(--cc-text)]">
        <code>{code}</code>
      </pre>
    </div>
  );
};

/**
 * Safe inline markdown tokenizer (no raw HTML, no dangerouslySetInnerHTML).
 * Supports inline code, validated links, bold, italic, and strikethrough.
 */
function renderInline(raw: string, keyPrefix: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const tokenRe =
    /(`[^`]+`)|(\[([^\]\n]+)\]\(([^)\s]+)\))|(\*\*[^*\n]+\*\*)|(~~[^~\n]+~~)|(\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let idx = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      out.push(raw.slice(lastIndex, match.index));
    }
    const key = `${keyPrefix}-${idx++}`;
    if (match[1]) {
      out.push(
        <code
          key={key}
          className="px-1.5 py-0.5 rounded-[4px] text-[12.5px] font-mono bg-[var(--cc-code-bg)] border border-[var(--cc-border)] text-[var(--cc-accent)]"
        >
          {match[1].slice(1, -1)}
        </code>,
      );
    } else if (match[2]) {
      const label = match[3];
      const safeHref = validateSafeMarkdownUrl(match[4]);
      if (safeHref) {
        out.push(
          <a
            key={key}
            href={safeHref}
            target={safeHref.startsWith('http') ? '_blank' : undefined}
            rel={safeHref.startsWith('http') ? 'noopener noreferrer' : undefined}
            className="text-[var(--cc-accent)] underline underline-offset-2 hover:text-[var(--cc-accent-hover)] break-all"
          >
            {label}
          </a>,
        );
      } else {
        out.push(<span key={key}>{match[0]}</span>);
      }
    } else if (match[5]) {
      out.push(
        <strong key={key} className="font-semibold text-[var(--cc-text)]">
          {renderInline(match[5].slice(2, -2), key)}
        </strong>,
      );
    } else if (match[6]) {
      out.push(
        <del key={key} className="line-through opacity-75">
          {renderInline(match[6].slice(2, -2), key)}
        </del>,
      );
    } else if (match[7]) {
      out.push(
        <em key={key} className="italic">
          {renderInline(match[7].slice(1, -1), key)}
        </em>,
      );
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < raw.length) {
    out.push(raw.slice(lastIndex));
  }
  return out;
}

function splitTableRow(line: string): string[] {
  const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return inner.split('|').map((c) => c.trim());
}

function isTableSeparator(line: string): boolean {
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

/**
 * Safe React-element markdown renderer.
 * - Zero raw HTML parsing (all `<script>`, `<img onerror=...>`, etc. render as escaped text).
 * - Validates all link schemes before emitting `<a>`.
 * - Supports fenced code blocks, headings, lists, blockquotes, pipe tables, horizontal rules, and inline styles.
 */
export const SafeMarkdown: React.FC<{ content: string }> = React.memo(({ content }) => {
  if (!content) return null;

  const segments = content.split(/(```[\s\S]*?```)/g);
  const rendered: React.ReactNode[] = [];

  segments.forEach((seg, segIdx) => {
    if (seg.startsWith('```') && seg.endsWith('```') && seg.length >= 6) {
      const inner = seg.slice(3, -3).replace(/^\n/, '');
      const nl = inner.indexOf('\n');
      let language = 'text';
      let code = inner;
      if (nl !== -1) {
        const firstLine = inner.slice(0, nl).trim();
        if (/^[a-zA-Z0-9_+-]{1,24}$/.test(firstLine)) {
          language = firstLine;
          code = inner.slice(nl + 1);
        }
      }
      rendered.push(<CodeFenceBlock key={`code-${segIdx}`} language={language} code={code.replace(/\n$/, '')} />);
      return;
    }

    const lines = seg.split('\n');
    let i = 0;
    const blockNodes: React.ReactNode[] = [];

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i++;
        continue;
      }

      if (/^([-*_]){3,}$/.test(trimmed)) {
        blockNodes.push(<hr key={`hr-${segIdx}-${i}`} className="my-3 border-[var(--cc-border)]" />);
        i++;
        continue;
      }

      const headingMatch = trimmed.match(/^(#{1,4})\s+(.*)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const body = renderInline(headingMatch[2], `h-${segIdx}-${i}`);
        if (level === 1) {
          blockNodes.push(<h2 key={`h-${segIdx}-${i}`} className="text-[18px] font-bold text-[var(--cc-text)] mt-4 mb-1.5">{body}</h2>);
        } else if (level === 2) {
          blockNodes.push(<h3 key={`h-${segIdx}-${i}`} className="text-[16px] font-semibold text-[var(--cc-text)] mt-3.5 mb-1.5">{body}</h3>);
        } else {
          blockNodes.push(<h4 key={`h-${segIdx}-${i}`} className="text-[14.5px] font-semibold text-[var(--cc-text)] mt-3 mb-1">{body}</h4>);
        }
        i++;
        continue;
      }

      // Blockquote group
      if (trimmed.startsWith('>')) {
        const quoteLines: string[] = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i++;
        }
        blockNodes.push(
          <blockquote
            key={`bq-${segIdx}-${i}`}
            className="my-2 pl-3 border-l-2 border-[var(--cc-accent)]/60 text-[13.5px] text-[var(--cc-muted)] space-y-1"
          >
            {quoteLines.map((ql, qIdx) => (
              <p key={qIdx}>{renderInline(ql, `bq-${segIdx}-${i}-${qIdx}`)}</p>
            ))}
          </blockquote>,
        );
        continue;
      }

      // Pipe table
      if (
        trimmed.includes('|') &&
        i + 1 < lines.length &&
        lines[i + 1].trim().includes('|') &&
        isTableSeparator(lines[i + 1])
      ) {
        const headers = splitTableRow(trimmed);
        i += 2;
        const rows: string[][] = [];
        while (i < lines.length && lines[i].trim().includes('|')) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        blockNodes.push(
          <div key={`tbl-${segIdx}-${i}`} className="my-2.5 overflow-x-auto claude-scroll rounded-[var(--radius-sm,9px)] border border-[var(--cc-border)]">
            <table className="w-full border-collapse text-[12.5px]">
              <thead className="bg-[var(--cc-sidebar)]">
                <tr>
                  {headers.map((h, hIdx) => (
                    <th key={hIdx} className="px-2.5 py-1.5 text-left font-semibold text-[var(--cc-text)] border-b border-[var(--cc-border)]">
                      {renderInline(h, `th-${segIdx}-${i}-${hIdx}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, rIdx) => (
                  <tr key={rIdx} className="border-b last:border-b-0 border-[var(--cc-border)]/70">
                    {headers.map((_, cIdx) => (
                      <td key={cIdx} className="px-2.5 py-1.5 text-[var(--cc-text)] align-top">
                        {renderInline(r[cIdx] ?? '', `td-${segIdx}-${i}-${rIdx}-${cIdx}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        continue;
      }

      // Unordered list
      if (/^[-*•]\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
          i++;
        }
        blockNodes.push(
          <ul key={`ul-${segIdx}-${i}`} className="my-1.5 pl-4 space-y-1 text-[14px] leading-[1.55] list-disc marker:text-[var(--cc-accent)]">
            {items.map((item, idx) => (
              <li key={idx}>{renderInline(item, `ul-${segIdx}-${i}-${idx}`)}</li>
            ))}
          </ul>,
        );
        continue;
      }

      // Ordered list
      if (/^\d+\.\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
          i++;
        }
        blockNodes.push(
          <ol key={`ol-${segIdx}-${i}`} className="my-1.5 pl-5 space-y-1 text-[14px] leading-[1.55] list-decimal marker:text-[var(--cc-muted)]">
            {items.map((item, idx) => (
              <li key={idx}>{renderInline(item, `ol-${segIdx}-${i}-${idx}`)}</li>
            ))}
          </ol>,
        );
        continue;
      }

      // Paragraph (accumulate consecutive plain lines)
      const paraLines: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !/^(#{1,4}\s+|>|[-*•]\s+|\d+\.\s+|([-*_]){3,}$)/.test(lines[i].trim())
      ) {
        if (
          lines[i].trim().includes('|') &&
          i + 1 < lines.length &&
          isTableSeparator(lines[i + 1])
        ) {
          break;
        }
        paraLines.push(lines[i]);
        i++;
      }
      if (paraLines.length > 0) {
        blockNodes.push(
          <p key={`p-${segIdx}-${i}`} className="text-[14px] leading-[1.6] text-[var(--cc-text)] whitespace-pre-wrap break-words">
            {renderInline(paraLines.join('\n'), `p-${segIdx}-${i}`)}
          </p>,
        );
      } else {
        // Safety advance so malformed input can never loop infinitely
        blockNodes.push(
          <p key={`p-raw-${segIdx}-${i}`} className="text-[14px] leading-[1.6] text-[var(--cc-text)] whitespace-pre-wrap break-words">
            {line}
          </p>,
        );
        i++;
      }
    }

    if (blockNodes.length > 0) {
      rendered.push(
        <div key={`seg-${segIdx}`} className="space-y-1.5">
          {blockNodes}
        </div>,
      );
    }
  });

  return <>{rendered}</>;
});

SafeMarkdown.displayName = 'SafeMarkdown';
