import type {
  HiveNode,
  HiveNodeData,
  HiveNodeKind,
  NodeIssueInfo,
  NodeRuntimeInfo,
  NodeStatus,
} from "./types";
import type { ValidationIssue } from "./validate";
import type { WorkflowRunStepRecord } from "./runsApi";

/**
 * One source of truth for "what does this node do" on the canvas and in
 * the inspector. Langflow/Flowise cards earn their density by showing the
 * node's key configuration inline; here every kind declares the handful
 * of fields that actually identify its behaviour, plus its named
 * inputs/outputs, and both surfaces render from the same summary.
 */

export interface SummaryRow {
  label: string;
  value: string;
  mono?: boolean;
}

export interface NodeSummary {
  rows: SummaryRow[];
  inputs: string[];
  outputs: string[];
  /** `{{variable}}` references found in the node's text fields. */
  variables: string[];
}

type Data = Record<string, unknown>;

function str(data: Data, key: string): string {
  const v = data[key];
  return typeof v === "string" ? v : "";
}

function num(data: Data, key: string): number | undefined {
  const v = data[key];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function row(rows: SummaryRow[], label: string, value: string, mono = false) {
  if (value.trim()) rows.push({ label, value, mono });
}

function referencedVariables(data: Data): string[] {
  const found = new Set<string>();
  for (const v of Object.values(data)) {
    if (typeof v !== "string") continue;
    for (const m of v.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)) found.add(m[1]);
  }
  return [...found];
}

const TRIGGER_LABEL: Record<string, string> = {
  manual: "Manual run",
  cron: "Cron schedule",
  webhook: "Webhook",
  "file-change": "File change",
};

const WAIT_LABEL: Record<string, string> = {
  all: "Wait for all",
  any: "Wait for any",
  first: "Wait for first",
};

/** Key configuration rows + named ports for one node, by kind. */
export function summarizeNodeData(
  kind: HiveNodeKind | string,
  raw: HiveNodeData | Data,
): NodeSummary {
  const data = raw as Data;
  const rows: SummaryRow[] = [];
  let inputs: string[] = ["input"];
  let outputs: string[] = ["output"];

  switch (kind) {
    case "trigger": {
      const triggerKind = str(data, "triggerKind") || "manual";
      row(rows, "Starts on", TRIGGER_LABEL[triggerKind] ?? triggerKind);
      if (triggerKind === "cron")
        row(rows, "Schedule", str(data, "cron") || "Not set", true);
      if (triggerKind === "webhook")
        row(rows, "Path", str(data, "webhookPath") || "Not set", true);
      if (triggerKind === "file-change")
        row(rows, "Watch pattern", str(data, "filePattern") || "Not set", true);
      inputs = [];
      outputs = ["run input"];
      break;
    }
    case "agentTask": {
      row(rows, "Harness", str(data, "harness") || "Not set");
      row(rows, "Model", str(data, "model") || "Harness default");
      row(rows, "Prompt", str(data, "prompt") || "No prompt set");
      const retries = num(data, "retries");
      if (retries !== undefined) row(rows, "Retries", `${retries}`);
      const timeout = num(data, "timeoutSec");
      if (timeout !== undefined) row(rows, "Timeout", `${timeout}s`);
      break;
    }
    case "reviewer": {
      row(rows, "Harness", str(data, "harness") || "Not set");
      row(rows, "Model", str(data, "model") || "Harness default");
      row(rows, "Rubric", str(data, "rubric") || "No rubric set");
      break;
    }
    case "llmCall": {
      row(rows, "Harness", str(data, "harness") || "Not set");
      row(rows, "Model", str(data, "model") || "Harness default");
      row(rows, "Prompt", str(data, "prompt") || "No prompt set");
      break;
    }
    case "gate": {
      row(
        rows,
        "Condition",
        str(data, "condition") || "No condition set",
        true,
      );
      outputs = ["true", "false"];
      break;
    }
    case "parallel": {
      const branches = num(data, "branches") ?? 2;
      row(rows, "Branches", `${branches}`);
      outputs = ["output"];
      break;
    }
    case "join": {
      row(
        rows,
        "Wait policy",
        WAIT_LABEL[str(data, "waitPolicy")] ?? "Wait for all",
      );
      break;
    }
    case "approval": {
      row(rows, "Approver", str(data, "approver") || "Anyone");
      row(rows, "Instructions", str(data, "instructions") || "No instructions");
      outputs = ["approved"];
      break;
    }
    case "tool": {
      row(rows, "Tool", str(data, "toolKind") || "shell");
      row(rows, "Command", str(data, "command") || "No command set", true);
      break;
    }
    case "output": {
      row(
        rows,
        "Result key",
        str(data, "resultKey") || "Workflow result",
        true,
      );
      outputs = [];
      break;
    }
    case "loop": {
      row(rows, "Items", str(data, "items") || "Not set", true);
      const max = num(data, "maxIterations");
      if (max !== undefined) row(rows, "Max iterations", `${max}`);
      break;
    }
    case "delay": {
      const wait = num(data, "waitSec") ?? 60;
      row(rows, "Wait", `${wait}s`);
      row(rows, "Wait for", str(data, "waitFor") || "Fixed delay", true);
      break;
    }
    case "subflow": {
      row(rows, "Workflow", str(data, "workflowName") || "Not set");
      row(rows, "Input", str(data, "input") || "No input set", true);
      break;
    }
    case "chatInput": {
      row(rows, "Placeholder", str(data, "placeholder") || "No prompt set");
      inputs = [];
      outputs = ["message"];
      break;
    }
    case "chatOutput": {
      row(rows, "Message", str(data, "message") || "No message set");
      outputs = [];
      break;
    }
    case "promptTemplate": {
      row(rows, "Template", str(data, "template") || "No template set", true);
      break;
    }
    case "structuredOutput": {
      row(rows, "Schema", str(data, "schema") || "No schema set", true);
      break;
    }
    case "note": {
      row(rows, "Note", str(data, "text") || "Empty note");
      inputs = [];
      outputs = [];
      break;
    }
    case "fileRead": {
      row(rows, "Pattern", str(data, "pattern") || "Not set", true);
      outputs = ["file content"];
      break;
    }
    case "fileWrite": {
      row(rows, "Path", str(data, "path") || "Not set", true);
      row(rows, "Content", str(data, "content") || "Empty", true);
      break;
    }
    case "transform": {
      row(rows, "Expression", str(data, "expression") || "Not set", true);
      outputs = ["value"];
      break;
    }
    case "setVariable": {
      const name = str(data, "name");
      row(rows, "Variable", name ? `$${name}` : "Not set", true);
      row(rows, "Value", str(data, "value") || "Empty", true);
      outputs = name ? [`$${name}`] : ["value"];
      break;
    }
    case "jsonParse": {
      row(rows, "Source", str(data, "source") || "Not set", true);
      row(rows, "Path", str(data, "path") || "Root", true);
      outputs = ["value"];
      break;
    }
    case "httpRequest": {
      row(rows, "Method", str(data, "method") || "GET", true);
      row(rows, "URL", str(data, "url") || "Not set", true);
      row(rows, "Body", str(data, "body") || "—", true);
      outputs = ["response"];
      break;
    }
    case "webSearch": {
      row(rows, "Query", str(data, "query") || "Not set");
      const max = num(data, "maxResults");
      if (max !== undefined) row(rows, "Max results", `${max}`);
      outputs = ["results"];
      break;
    }
    case "urlFetch": {
      row(rows, "URL", str(data, "url") || "Not set", true);
      outputs = ["markdown"];
      break;
    }
    case "notify": {
      row(rows, "Channel", str(data, "channel") || "Not set");
      row(rows, "Message", str(data, "message") || "No message set");
      break;
    }
    case "vectorSearch": {
      row(rows, "Query", str(data, "query") || "Not set");
      const max = num(data, "maxResults");
      if (max !== undefined) row(rows, "Max results", `${max}`);
      outputs = ["matches"];
      break;
    }
    default: {
      row(rows, "Type", String(kind));
      break;
    }
  }

  return { rows, inputs, outputs, variables: referencedVariables(data) };
}

export function summarizeNode(
  node: Pick<HiveNode, "type" | "data">,
): NodeSummary {
  return summarizeNodeData(node.type, node.data);
}

/* ------------------------------------------------------------------ */
/* Runtime + validation overlays                                       */
/* ------------------------------------------------------------------ */

/** "90s", "3m", "1h12m" — same clock vocabulary as the run panel. */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h${m % 60 > 0 ? `${m % 60}m` : ""}`;
}

function preview(text: string, max = 140): string {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

const STEP_STATUS_MAP: Record<string, NodeStatus> = {
  success: "ok",
  failed: "failed",
  running: "running",
  waiting_approval: "waiting",
};

/** One persisted run step → the canvas runtime overlay for its node. */
export function runtimeFromStep(step: WorkflowRunStepRecord): NodeRuntimeInfo {
  return {
    status: STEP_STATUS_MAP[step.status] ?? "idle",
    stepStatus: step.status,
    durationMs:
      step.finished_at != null
        ? Math.max(0, step.finished_at - step.started_at)
        : null,
    outputPreview: preview(step.output ?? ""),
    errorPreview: preview(step.error ?? ""),
    startedAt: step.started_at,
    finishedAt: step.finished_at,
  };
}

/** Run steps (latest wins per node) → overlay map keyed by node id. */
export function runtimeByNode(
  steps: WorkflowRunStepRecord[],
): Record<string, NodeRuntimeInfo> {
  const out: Record<string, NodeRuntimeInfo> = {};
  for (const s of steps) out[s.node_id] = runtimeFromStep(s);
  return out;
}

/** Validation issues grouped by the node they blame. */
export function issuesByNode(
  issues: ValidationIssue[],
): Record<string, NodeIssueInfo[]> {
  const out: Record<string, NodeIssueInfo[]> = {};
  for (const i of issues) {
    if (!i.nodeId) continue;
    (out[i.nodeId] ??= []).push({ severity: i.severity, message: i.message });
  }
  return out;
}

/**
 * Attaches runtime + issue overlays for display. Returns new node objects;
 * the base graph state is untouched, and `sanitizeNodes` strips the
 * overlays if a display node ever reaches the save path.
 */
export function withRunOverlay(
  nodes: HiveNode[],
  issues: ValidationIssue[],
  runtime: Record<string, NodeRuntimeInfo>,
): HiveNode[] {
  const byNode = issuesByNode(issues);
  return nodes.map((n) => ({
    ...n,
    data: {
      ...n.data,
      runtime: runtime[n.id],
      issues: byNode[n.id],
    },
  }));
}
