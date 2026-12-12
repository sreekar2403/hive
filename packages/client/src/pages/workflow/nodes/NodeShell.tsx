import type { CSSProperties, ReactNode } from "react";
import { Handle, Position } from "@xyflow/react";
import { AlertTriangle, Clock3 } from "lucide-react";
import { Badge } from "../../../components/ui";
import { cn } from "../../../lib/cn";
import type { NodeIssueInfo, NodeRuntimeInfo, NodeStatus } from "../types";
import { formatDuration, type SummaryRow } from "../nodeSummary";

const STATUS_TONE: Record<
  NodeStatus,
  "neutral" | "accent" | "ok" | "danger" | "warn"
> = {
  idle: "neutral",
  running: "accent",
  ok: "ok",
  failed: "danger",
  waiting: "warn",
};

const STATUS_LABEL: Record<NodeStatus, string> = {
  idle: "Idle",
  running: "Running",
  ok: "OK",
  failed: "Failed",
  waiting: "Waiting approval",
};

const RUNTIME_LABEL: Record<string, string> = {
  success: "OK",
  failed: "Failed",
  running: "Running",
  waiting_approval: "Waiting approval",
  pending: "Pending",
  skipped: "Skipped",
};

/** Category spine color, keyed off the eyebrow the node component passes. */
function categoryAccent(eyebrow?: string): string {
  const e = eyebrow ?? "";
  if (/agent|llm|reviewer|chat/i.test(e)) return "#1f8f77";
  if (/gate|parallel|join|loop|condition/i.test(e)) return "#4f52c4";
  if (/approval/i.test(e)) return "#96690f";
  if (/tool|http|web|url|notify/i.test(e)) return "#c2532a";
  if (/file|data|json|transform|variable|template|vector/i.test(e))
    return "#3a63b0";
  if (/trigger/i.test(e)) return "#2f7a5a";
  return "var(--hive-border-strong)";
}

export interface HandleSpec {
  type: "source" | "target";
  position: Position;
  id?: string;
  style?: CSSProperties;
}

/**
 * Visual chrome shared by every node type, modelled on Langflow/Flowise
 * cards: a type eyebrow and status in the header, the node's key
 * configuration as labelled rows, named input/output ports, the last
 * run's result, and any validation issues. Individual node components
 * only supply icon/title/handles plus the summary for their kind.
 */
export function NodeShell({
  icon: Icon,
  title,
  subtitle,
  eyebrow,
  status = "idle",
  runtime,
  issues,
  summary,
  inputs,
  outputs,
  selected,
  handles,
  children,
  width = 252,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  subtitle?: string;
  /** Node type/category shown above the title, e.g. "Agent Task". */
  eyebrow?: string;
  status?: NodeStatus;
  /** Last-run overlay; wins over the saved `status` when present. */
  runtime?: NodeRuntimeInfo;
  issues?: NodeIssueInfo[];
  summary?: SummaryRow[];
  inputs?: string[];
  outputs?: string[];
  selected?: boolean;
  handles: HandleSpec[];
  children?: ReactNode;
  width?: number;
}) {
  const effectiveStatus = runtime?.status ?? status;
  const errorIssues = issues?.filter((i) => i.severity === "error") ?? [];
  const runtimeText = runtime
    ? (RUNTIME_LABEL[runtime.stepStatus] ?? runtime.stepStatus)
    : null;
  const runtimeDetail = runtime?.errorPreview || runtime?.outputPreview || "";

  return (
    <div
      className={cn(
        "relative rounded-lg border bg-surface shadow-card transition-colors [overflow-wrap:anywhere]",
        selected
          ? "border-accent-line ring-2 ring-accent-soft"
          : errorIssues.length > 0
            ? "border-danger/60 hover:border-danger"
            : issues && issues.length > 0
              ? "border-warn/70 hover:border-warn"
              : "border-line hover:border-line-strong",
      )}
      style={{
        width,
        borderLeft: `3px solid ${categoryAccent(eyebrow)}`,
        ...(effectiveStatus === "running"
          ? { boxShadow: "0 0 0 2px var(--hive-accent-line)" }
          : {}),
      }}
    >
      <div className="flex items-start gap-2 px-2.5 pt-2.5">
        <span
          className={cn(
            "flex items-center justify-center size-6 rounded-md shrink-0",
            selected ? "bg-accent-soft text-accent" : "bg-surface-2 text-muted",
          )}
        >
          <Icon className="size-3.5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          {eyebrow ? (
            <div className="text-[9px] font-medium uppercase tracking-wider text-faint truncate">
              {eyebrow}
            </div>
          ) : null}
          <div className="text-[12.5px] font-medium text-ink truncate">
            {title}
          </div>
          {subtitle ? (
            <div className="text-[11px] text-muted truncate">{subtitle}</div>
          ) : null}
        </div>
        <div className="flex flex-col items-end gap-1 shrink-0">
          <Badge
            tone={STATUS_TONE[effectiveStatus]}
            className={
              effectiveStatus === "running"
                ? "motion-safe:animate-pulse"
                : undefined
            }
          >
            {STATUS_LABEL[effectiveStatus]}
          </Badge>
          {issues && issues.length > 0 ? (
            <span
              className={cn(
                "inline-flex items-center gap-1 text-[10px] font-medium",
                errorIssues.length > 0 ? "text-danger" : "text-warn",
              )}
              title={issues.map((i) => i.message).join("\n")}
            >
              <AlertTriangle className="size-3" aria-hidden="true" />
              {issues.length}
            </span>
          ) : null}
        </div>
      </div>

      {selected && summary && summary.length > 0 ? (
        <dl className="mx-2.5 mt-2 rounded-md border border-line/70 bg-surface-2/60 px-2 py-1.5 flex flex-col gap-1 overflow-hidden">
          {summary.map((r) => (
            <div key={r.label} className="flex items-baseline gap-2 min-w-0">
              <dt className="text-[9.5px] uppercase tracking-wide text-faint shrink-0 w-16 truncate">
                {r.label}
              </dt>
              <dd
                className={cn(
                  "text-[11px] text-ink min-w-0 break-words line-clamp-2",
                  r.mono && "font-mono",
                )}
              >
                {r.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      {selected && children ? (
        <div className="px-2.5 pb-1 pt-2 text-[11px] text-muted min-w-0 overflow-hidden break-words [overflow-wrap:anywhere] line-clamp-3">
          {children}
        </div>
      ) : null}

      {selected && (inputs?.length || outputs?.length) && (
        <div className="flex items-center justify-between gap-2 px-2.5 pt-2 text-[9.5px] font-mono uppercase tracking-wide text-faint">
          <span className="min-w-0 truncate">
            {inputs && inputs.length > 0 ? `IN · ${inputs.join(", ")}` : ""}
          </span>
          <span className="min-w-0 truncate text-right">
            {outputs && outputs.length > 0 ? `${outputs.join(", ")} · OUT` : ""}
          </span>
        </div>
      )}

      {runtime ? (
        <div
          className={cn(
            "mx-2.5 mt-2 mb-2.5 rounded-md border px-2 py-1.5 overflow-hidden",
            runtime.stepStatus === "failed"
              ? "border-danger/50 bg-danger-soft/60"
              : runtime.stepStatus === "waiting_approval"
                ? "border-warn/60 bg-warn-soft/60"
                : "border-line/70 bg-surface-2/60",
          )}
        >
          <div className="flex items-center gap-1.5 text-[10px] font-medium text-muted">
            <Clock3 className="size-3 shrink-0" aria-hidden="true" />
            <span>
              Last run · {runtimeText}
              {runtime.durationMs != null
                ? ` · ${formatDuration(runtime.durationMs)}`
                : ""}
            </span>
          </div>
          {runtimeDetail ? (
            <p
              className={cn(
                "mt-0.5 text-[11px] leading-snug break-words line-clamp-2",
                runtime.errorPreview ? "text-danger" : "text-ink",
              )}
            >
              {runtimeDetail}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="pb-2.5" />
      )}

      {handles.map((h, i) => (
        <Handle
          key={h.id ?? `${h.type}-${i}`}
          type={h.type}
          position={h.position}
          id={h.id}
          style={h.style}
          className="hive-handle"
        />
      ))}
    </div>
  );
}

/** Truncates long free text for the compact canvas card view. */
export function truncate(value: string | undefined, max = 56): string {
  if (!value) return "";
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}
