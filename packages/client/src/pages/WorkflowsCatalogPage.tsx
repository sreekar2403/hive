import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bot, GitBranch, Play, Plus, Sparkles } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  StatusDot,
} from "../components/ui";
import { useProjects } from "../state/ProjectContext";
import { createWorkflow, listAllWorkflows } from "./workflow/api";
import { listRuns } from "./workflow/runsApi";
import type { HiveEdge, HiveNode, WorkflowRecord } from "./workflow/types";
import { formatRelativeTime } from "./memory/format";
import { cn } from "../lib/cn";

/**
 * Workflow catalog — the orchestrator's front door. One card per flow with
 * its graph thumbnail and live health (last run, success rate), instead of
 * a dropdown buried in the builder header. Publishing state is the badge
 * that matters: a published workflow is a chat agent.
 */

interface FlowStats {
  runs: number;
  successes: number;
  lastStatus: string | null;
  lastAt: number | null;
}

export function MiniGraph({
  nodes,
  edges,
}: {
  nodes: HiveNode[];
  edges: HiveEdge[];
}) {
  if (nodes.length === 0) {
    return (
      <div className="h-20 flex items-center justify-center text-[11px] text-faint">
        No steps yet
      </div>
    );
  }
  const xs = nodes.map((n) => n.position.x);
  const ys = nodes.map((n) => n.position.y);
  const minX = Math.min(...xs) - 40;
  const minY = Math.min(...ys) - 40;
  const w = Math.max(...xs) - minX + 320;
  const h = Math.max(...ys) - minY + 140;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return (
    <svg
      viewBox={`${minX} ${minY} ${w} ${h}`}
      preserveAspectRatio="xMidYMid meet"
      className="h-20 w-full"
      aria-hidden="true"
    >
      {edges.map((e) => {
        const a = byId.get(e.source);
        const b = byId.get(e.target);
        if (!a || !b) return null;
        const x1 = a.position.x + 252;
        const y1 = a.position.y + 24;
        const x2 = b.position.x;
        const y2 = b.position.y + 24;
        const mid = Math.max(24, Math.abs(x2 - x1) / 2);
        return (
          <path
            key={e.id}
            d={`M ${x1} ${y1} C ${x1 + mid} ${y1}, ${x2 - mid} ${y2}, ${x2} ${y2}`}
            fill="none"
            stroke="var(--hive-border-strong)"
            strokeWidth={5}
          />
        );
      })}
      {nodes.map((n) => (
        <g key={n.id}>
          <rect
            x={n.position.x}
            y={n.position.y}
            width={252}
            height={48}
            rx={14}
            fill="var(--hive-surface)"
            stroke="var(--hive-border-strong)"
            strokeWidth={4}
          />
          <circle
            cx={n.position.x + 26}
            cy={n.position.y + 24}
            r={9}
            fill="var(--hive-accent)"
          />
          <text
            x={n.position.x + 46}
            y={n.position.y + 30}
            fontSize={19}
            fill="var(--hive-text)"
            style={{ fontFamily: "inherit" }}
          >
            {n.data.label?.slice(0, 22) || n.type}
          </text>
        </g>
      ))}
    </svg>
  );
}

function node(
  id: string,
  type: HiveNode["type"],
  x: number,
  y: number,
  data: Record<string, unknown>,
): HiveNode {
  return { id, type, position: { x, y }, data } as HiveNode;
}

const TEMPLATES: Array<{
  name: string;
  blurb: string;
  build: () => { nodes: HiveNode[]; edges: HiveEdge[] };
}> = [
  {
    name: "Bug-fix pipeline",
    blurb: "Agent fixes, reviewer checks, human approves",
    build: () => ({
      nodes: [
        node("n1", "trigger", 0, 0, {
          label: "Manual run",
          triggerKind: "manual",
        }),
        node("n2", "agentTask", 380, 0, {
          label: "Fix it",
          harness: "opencode",
          model: "",
          prompt:
            "Fix the issue described in {{input}}. Run the project tests and summarize.",
          retries: 2,
          timeoutSec: 600,
        }),
        node("n3", "reviewer", 760, 0, {
          label: "Review",
          harness: "claude-code",
          model: "",
          rubric:
            "Correctness of the fix; tests actually run; no unrelated files touched.",
        }),
        node("n4", "approval", 1140, 0, {
          label: "Approve",
          approver: "",
          instructions: "Accept the fix and the review verdict?",
        }),
        node("n5", "output", 1520, 0, { label: "Result", resultKey: "" }),
      ],
      edges: [
        { id: "e1", source: "n1", target: "n2" },
        { id: "e2", source: "n2", target: "n3" },
        { id: "e3", source: "n3", target: "n4" },
        { id: "e4", source: "n4", target: "n5" },
      ],
    }),
  },
  {
    name: "Research digest",
    blurb: "Search the web, brief it, approve, save",
    build: () => ({
      nodes: [
        node("n1", "trigger", 0, 0, {
          label: "Manual run",
          triggerKind: "manual",
        }),
        node("n2", "webSearch", 380, 0, {
          label: "Search",
          query: "{{input}}",
          maxResults: 5,
        }),
        node("n3", "llmCall", 760, 0, {
          label: "Brief",
          harness: "opencode",
          model: "",
          prompt:
            "Write a ranked digest of these results with links:\n\n{{n2}}",
        }),
        node("n4", "approval", 1140, 0, {
          label: "Approve",
          approver: "",
          instructions: "Is this digest worth saving?",
        }),
        node("n5", "fileWrite", 1520, 0, {
          label: "Save digest",
          path: "research/digest.md",
          content: "# Digest\n\n{{n3}}",
        }),
      ],
      edges: [
        { id: "e1", source: "n1", target: "n2" },
        { id: "e2", source: "n2", target: "n3" },
        { id: "e3", source: "n3", target: "n4" },
        { id: "e4", source: "n4", target: "n5" },
      ],
    }),
  },
];

export function WorkflowsCatalogPage() {
  const { activeProject, activeProjectId, projects } = useProjects();
  const navigate = useNavigate();
  const [workflows, setWorkflows] = useState<WorkflowRecord[]>([]);
  const [stats, setStats] = useState<Record<string, FlowStats>>({});
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [filter, setFilter] = useState<"all" | "current" | "none">("all");
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await listAllWorkflows();
      setWorkflows(list);
      const entries = await Promise.all(
        list.map(async (w) => {
          try {
            const runs = await listRuns(w.id);
            const successes = runs.filter((r) => r.status === "success").length;
            return [
              w.id,
              {
                runs: runs.length,
                successes,
                lastStatus: runs[0]?.status ?? null,
                lastAt: runs[0]?.started_at ?? null,
              },
            ] as const;
          } catch {
            return [
              w.id,
              { runs: 0, successes: 0, lastStatus: null, lastAt: null },
            ] as const;
          }
        }),
      );
      setStats(Object.fromEntries(entries));
    } catch {
      setWorkflows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads server state into the catalog
    void load();
  }, [load]);

  function projectIdOf(w: WorkflowRecord): string | null {
    return (
      w.projectId ?? (w as { project_id?: string | null }).project_id ?? null
    );
  }

  function projectNameOf(w: WorkflowRecord): string {
    const pid = projectIdOf(w);
    if (!pid) return "No project";
    return projects.find((p) => p.id === pid)?.name ?? "Other project";
  }

  const filtered = workflows.filter((w) => {
    const pid = projectIdOf(w);
    if (filter === "current" && pid !== activeProjectId) return false;
    if (filter === "none" && pid !== null) return false;
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      const hay = `${w.name} ${w.description ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const filterChips: Array<{ id: typeof filter; label: string }> = [
    { id: "all", label: `All workflows (${workflows.length})` },
    {
      id: "current",
      label: activeProject
        ? `This project · ${activeProject.name}`
        : "This project",
    },
    { id: "none", label: "No project" },
  ];

  async function handleCreate() {
    if (!activeProjectId || !newName.trim()) return;
    const created = await createWorkflow({
      name: newName.trim(),
      projectId: activeProjectId,
      nodes: [],
      edges: [],
    });
    setCreating(false);
    setNewName("");
    navigate(`/workflows/${created.id}`);
  }

  async function handleTemplate(t: (typeof TEMPLATES)[number]) {
    if (!activeProjectId) return;
    const graph = t.build();
    const created = await createWorkflow({
      name: t.name,
      projectId: activeProjectId,
      nodes: graph.nodes,
      edges: graph.edges,
    });
    navigate(`/workflows/${created.id}`);
  }

  if (!activeProject) {
    return (
      <div className="p-6 h-full flex flex-col">
        <PageHeader eyebrow="Orchestrate" title="Workflows" />
        <EmptyState
          icon={<GitBranch />}
          title="No project selected"
          description="Pick a project from the switcher above to build workflows for it."
        />
      </div>
    );
  }

  return (
    <div className="p-6 flex flex-col gap-5 max-w-6xl">
      <PageHeader
        eyebrow="Orchestrate"
        title="Workflows"
        description="Repeatable flows of agents, gates, and approvals. Publish one and it becomes an agent you can run from Chat."
        actions={
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus className="size-4" /> New workflow
          </Button>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {TEMPLATES.map((t) => (
          <button
            key={t.name}
            onClick={() => void handleTemplate(t)}
            className="text-left rounded-lg border border-dashed border-line-strong bg-surface px-4 py-3 hover:border-accent transition-colors"
          >
            <span className="flex items-center gap-2 text-[13px] font-medium text-ink">
              <Sparkles className="size-4 text-accent" />
              Start from template: {t.name}
            </span>
            <span className="block text-[12px] text-muted mt-1">{t.blurb}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {filterChips.map((c) => (
          <button
            key={c.id}
            onClick={() => setFilter(c.id)}
            aria-pressed={filter === c.id}
            className={cn(
              "h-7 px-2.5 rounded-full border text-[12px] transition-colors",
              filter === c.id
                ? "bg-accent-soft border-accent-line text-ink font-medium"
                : "border-line text-muted hover:text-ink hover:bg-surface-2",
            )}
          >
            {c.label}
          </button>
        ))}
        <span className="ml-auto w-56">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search workflows…"
            aria-label="Search workflows"
          />
        </span>
      </div>

      {loading ? (
        <p className="text-[13px] text-muted">Loading workflows…</p>
      ) : workflows.length === 0 ? (
        <EmptyState
          icon={<GitBranch />}
          title="No workflows yet"
          description="A workflow chains agent steps, branches, and approvals into something you can run on a schedule — or publish as a chat agent."
          action={
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus className="size-4" /> Create workflow
            </Button>
          }
        />
      ) : filtered.length === 0 ? (
        <p className="text-[13px] text-muted">
          No workflows match this filter — everything is under “All workflows”.
        </p>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {filtered.map((w) => {
            const s = stats[w.id];
            const rate =
              s && s.runs > 0 ? Math.round((s.successes / s.runs) * 100) : null;
            return (
              <Card key={w.id} className="overflow-hidden">
                <button
                  onClick={() => navigate(`/workflows/${w.id}`)}
                  className="block w-full text-left"
                >
                  <div className="px-4 pt-3 pb-1 flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-[15px] font-semibold text-ink truncate">
                        {w.name}
                      </div>
                      <div className="text-[11px] text-faint mt-0.5">
                        {w.nodes.length} steps · {projectNameOf(w)} · updated{" "}
                        {formatRelativeTime(w.updated_at)}
                      </div>
                    </div>
                    {w.tool_enabled ? (
                      <Badge tone="ok">
                        <Bot className="size-3 mr-1" />
                        Chat agent v{w.published_version ?? 1}
                      </Badge>
                    ) : (
                      <Badge tone="neutral">Draft</Badge>
                    )}
                  </div>
                  <div className="px-2">
                    <MiniGraph nodes={w.nodes} edges={w.edges} />
                  </div>
                  <div className="px-4 py-2.5 border-t border-line flex items-center gap-3 text-[11px] text-muted">
                    {s?.lastStatus ? (
                      <>
                        <StatusDot
                          tone={
                            s.lastStatus === "success"
                              ? "ok"
                              : s.lastStatus === "failed" ||
                                  s.lastStatus === "cancelled"
                                ? "danger"
                                : "accent"
                          }
                          pulse={[
                            "running",
                            "waiting_approval",
                            "queued",
                          ].includes(s.lastStatus)}
                        />
                        <span className="capitalize">
                          {s.lastStatus.replace("_", " ")}
                        </span>
                        {s.lastAt ? (
                          <span>· {formatRelativeTime(s.lastAt)}</span>
                        ) : null}
                      </>
                    ) : (
                      <span className="text-faint">Never run</span>
                    )}
                    {rate !== null ? (
                      <span
                        className={cn(
                          rate >= 80
                            ? "text-ok"
                            : rate >= 50
                              ? "text-warn"
                              : "text-danger",
                        )}
                      >
                        {rate}% success · {s?.runs} runs
                      </span>
                    ) : null}
                    <span className="ml-auto inline-flex items-center gap-1 text-accent">
                      <Play className="size-3" /> Open
                    </span>
                  </div>
                </button>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title="New workflow"
        description={`Created in ${activeProject.name}.`}
        footer={
          <>
            <Button onClick={() => setCreating(false)}>Cancel</Button>
            <Button
              variant="primary"
              onClick={() => void handleCreate()}
              disabled={!newName.trim()}
            >
              Create workflow
            </Button>
          </>
        }
      >
        <Field label="Name" required>
          {(id) => (
            <Input
              id={id}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Nightly test sweep"
              autoFocus
              onKeyDown={(e) => e.key === "Enter" && void handleCreate()}
            />
          )}
        </Field>
      </Modal>
    </div>
  );
}
