import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Markdown } from "../../components/Markdown";
import { cn } from "../../lib/cn";

/**
 * Renders one step's output the way a human reads it: prose steps as
 * markdown at text size, shell/HTTP steps as a code block, JSON payloads
 * as an expandable tree. Replaces the old uniform 11px `<pre>` dump that
 * made every step — a paragraph, a shell log, a JSON envelope — look
 * like the same unreadable noise.
 */

const CODE_NODE_TYPES = new Set(["tool", "httpRequest", "urlFetch"]);

function tryParseJson(text: string): unknown | null {
  const t = text.trim();
  if (!t.startsWith("{") && !t.startsWith("[")) return null;
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
}

function JsonValue({ value, depth = 0 }: { value: unknown; depth?: number }) {
  if (value === null) return <span className="text-faint">null</span>;
  if (typeof value === "string") {
    return <span className="text-ok break-words">“{value}”</span>;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return <span className="text-accent">{String(value)}</span>;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="text-faint">[]</span>;
    return (
      <details open={depth < 2} className="ml-1">
        <summary className="cursor-pointer text-muted">
          [{value.length} items]
        </summary>
        <div className="ml-3 border-l border-line pl-2.5 flex flex-col gap-0.5">
          {value.map((v, i) => (
            <div key={i} className="flex gap-1.5">
              <span className="text-faint shrink-0">{i}.</span>
              <JsonValue value={v} depth={depth + 1} />
            </div>
          ))}
        </div>
      </details>
    );
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return <span className="text-faint">{"{}"}</span>;
    return (
      <details open={depth < 2} className="ml-1">
        <summary className="cursor-pointer text-muted">
          {"{ "}
          {entries.length} keys
          {" }"}
        </summary>
        <div className="ml-3 border-l border-line pl-2.5 flex flex-col gap-0.5">
          {entries.map(([k, v]) => (
            <div key={k} className="flex gap-1.5 min-w-0">
              <span className="text-ink font-medium shrink-0">{k}:</span>
              <JsonValue value={v} depth={depth + 1} />
            </div>
          ))}
        </div>
      </details>
    );
  }
  return <span>{String(value)}</span>;
}

export function OutputRenderer({
  text,
  nodeType,
  className,
}: {
  text: string;
  nodeType?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  if (!text?.trim()) {
    return <p className="text-[13px] text-muted">No output yet.</p>;
  }
  const json = CODE_NODE_TYPES.has(nodeType ?? "") ? null : tryParseJson(text);
  const isCode = !json && CODE_NODE_TYPES.has(nodeType ?? "");

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard unavailable (permissions) — the text is right there.
    }
  }

  return (
    <div className={cn("relative group/out", className)}>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label="Copy output"
        title="Copy output"
        className="absolute right-1.5 top-1.5 z-10 inline-flex items-center gap-1 rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] text-muted opacity-0 group-hover/out:opacity-100 focus:opacity-100 transition-opacity"
      >
        {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
        {copied ? "Copied" : "Copy"}
      </button>
      {json !== null ? (
        <div className="max-h-[50vh] overflow-auto rounded-md border border-line bg-surface-2/60 px-3 py-2 font-mono text-[12px] leading-relaxed">
          <JsonValue value={json} />
        </div>
      ) : isCode ? (
        <pre className="max-h-[50vh] overflow-auto rounded-md border border-line bg-surface-2/60 px-3 py-2 font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-words">
          {text}
        </pre>
      ) : (
        <div className="max-h-[50vh] overflow-auto rounded-md border border-line bg-surface px-3.5 py-2.5 text-[13px] leading-relaxed text-ink break-words">
          <Markdown>{text}</Markdown>
        </div>
      )}
    </div>
  );
}

/** Parse a step's persisted artifacts JSON; null when absent/malformed. */
export function parseStepArtifacts(raw?: string | null): {
  filesChanged: string[];
  harness?: string;
  model?: string;
} | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      filesChanged?: unknown;
      harness?: unknown;
      model?: unknown;
    };
    return {
      filesChanged: Array.isArray(parsed.filesChanged)
        ? parsed.filesChanged.filter((f): f is string => typeof f === "string")
        : [],
      ...(typeof parsed.harness === "string" && parsed.harness
        ? { harness: parsed.harness }
        : {}),
      ...(typeof parsed.model === "string" && parsed.model
        ? { model: parsed.model }
        : {}),
    };
  } catch {
    return null;
  }
}
