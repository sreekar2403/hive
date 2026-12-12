import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Building2,
  FolderGit2,
  GitCompare,
  GitBranch,
  MessageSquare,
  ShieldCheck,
} from "lucide-react";
import {
  Badge,
  Card,
  CardHeader,
  EmptyState,
  StatusDot,
} from "../components/ui";
import { API, subscribeToEvents } from "../lib/api";
import { useProjects } from "../state/ProjectContext";
import { cn } from "../lib/cn";
import { STATUS_LABEL, STATUS_TONE } from "./kanban/constants";
import type { KanbanTask } from "./kanban/types";
import { formatRelativeTime } from "./memory/format";
import { useActivityStats } from "./dashboard/useActivityStats";
import { ActivityHeatmap } from "./dashboard/ActivityHeatmap";

/**
 * Project home — the page Hive opens on.
 *
 * Deliberately project-first (HIVE_V2_PLAN.md §9): which repo am I in, what
 * is running there, what needs my review, and how do I start work. The
 * activity heatmap is demoted to a strip at the bottom; it used to be the
 * hero, above the actual work.
 */

interface AgentSnapshot {
  id: string;
  name: string;
  harness: string;
  phase: string;
  taskId: string | null;
  taskPrompt: string | null;
  startedAt: number | null;
}

interface GitStatus {
  branch: string | null;
  staged: unknown[];
  unstaged: unknown[];
  untracked: unknown[];
}

interface HarnessProbe {
  id: string;
  available: boolean;
  version: string | null;
}

interface CanonTaskItem {
  id: string;
  prompt: string;
  status: string;
  latest_tier: string | null;
  updated_at: number;
}

const TIER_TONE: Record<string, "ok" | "accent" | "neutral" | "danger"> = {
  verified: "ok",
  reviewed: "accent",
  unverified: "neutral",
  failed: "danger",
};

const CANON_STATUS_TONE: Record<
  string,
  "ok" | "accent" | "info" | "warn" | "neutral" | "danger"
> = {
  created: "neutral",
  planning: "neutral",
  ready: "neutral",
  running: "accent",
  verifying: "info",
  retrying: "warn",
  review_required: "warn",
  approved: "ok",
  delivered: "ok",
  failed: "danger",
  cancelled: "neutral",
  blocked: "danger",
};

const startTaskClass =
  "inline-flex items-center justify-center gap-2 h-9 px-3.5 rounded-md border border-transparent bg-accent text-accent-fg text-sm font-medium transition-colors hover:bg-accent-hover";

export function Dashboard() {
  const {
    projects,
    repositories,
    activeProject,
    activeProjectId,
    isGeneralWorkspace,
    setActiveProjectId,
  } = useProjects();
  const [agents, setAgents] = useState<AgentSnapshot[]>([]);
  const [git, setGit] = useState<GitStatus | null>(null);
  const [harnesses, setHarnesses] = useState<HarnessProbe[]>([]);
  const [recent, setRecent] = useState<KanbanTask[]>([]);
  const [canonTasks, setCanonTasks] = useState<CanonTaskItem[]>([]);
  const [pendingSoul, setPendingSoul] = useState(0);
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [loading, setLoading] = useState(true);

  const statsProjectId = isGeneralWorkspace ? null : activeProjectId;
  const { stats } = useActivityStats(statsProjectId, Boolean(activeProject));

  const load = useCallback(async () => {
    // Each panel degrades on its own — one missing endpoint shouldn't
    // blank the whole home page.
    const canonPath = isGeneralWorkspace
      ? "/api/canonical/tasks?limit=20"
      : activeProjectId
        ? `/api/canonical/tasks?projectId=${encodeURIComponent(activeProjectId)}&limit=20`
        : null;
    const [agentsRes, gitRes, harnessRes, tasksRes, canonRes, brainRes, apprRes] =
      await Promise.allSettled([
        API.get<{ agents: AgentSnapshot[] }>("/api/agents"),
        activeProjectId
          ? API.get<GitStatus>(`/api/git/status?projectId=${activeProjectId}`)
          : Promise.reject(new Error("no project")),
        API.get<{ harnesses: HarnessProbe[] }>("/api/settings/harnesses"),
        activeProjectId
          ? API.get<{ tasks: KanbanTask[]; total: number }>(
              `/api/tasks?projectId=${encodeURIComponent(activeProjectId)}&limit=20`,
            )
          : Promise.reject(new Error("no project")),
        canonPath
          ? API.get<{ tasks: CanonTaskItem[] }>(canonPath)
          : Promise.reject(new Error("no project")),
        API.get<{ pendingSuggestions: number }>(
          `/api/brain${activeProjectId ? `?projectId=${encodeURIComponent(activeProjectId)}` : ""}`,
        ),
        API.get<unknown[]>("/api/workflows/approvals"),
      ]);

    setAgents(agentsRes.status === "fulfilled" ? agentsRes.value.agents : []);
    setGit(gitRes.status === "fulfilled" ? gitRes.value : null);
    setHarnesses(
      harnessRes.status === "fulfilled" ? harnessRes.value.harnesses : [],
    );
    setRecent(
      tasksRes.status === "fulfilled"
        ? [...tasksRes.value.tasks]
            .sort((a, b) => b.updated_at - a.updated_at)
            .slice(0, 8)
        : [],
    );
    setCanonTasks(
      canonRes.status === "fulfilled" ? canonRes.value.tasks : [],
    );
    setPendingSoul(
      brainRes.status === "fulfilled"
        ? (brainRes.value.pendingSuggestions ?? 0)
        : 0,
    );
    setPendingApprovals(
      apprRes.status === "fulfilled" && Array.isArray(apprRes.value)
        ? apprRes.value.length
        : 0,
    );
    setLoading(false);
  }, [activeProjectId, isGeneralWorkspace]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const unsubscribe = subscribeToEvents(() => void load());
    const interval = setInterval(() => void load(), 15000);
    return () => {
      unsubscribe();
      clearInterval(interval);
    };
  }, [load]);

  if (!activeProject) {
    return (
      <div className="p-6 h-full flex flex-col">
        <EmptyState
          icon={<FolderGit2 />}
          title="No project yet"
          description="Add a git repository from the switcher above and Hive will start working on it."
        />
      </div>
    );
  }

  const uncommitted = git
    ? git.staged.length + git.unstaged.length + git.untracked.length
    : null;
  const runningAgents = agents.filter((a) => a.taskId).length;
  const awaitingReview = canonTasks.filter(
    (t) => t.status === "review_required",
  ).length;
  const readyHarnesses = harnesses.filter((h) => h.available).length;
  const generalProject = projects.find((p) => p.virtual);

  return (
    <div className="p-6 space-y-4">
      {/* Project header */}
      <div className="flex items-start justify-between gap-6">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted mb-1">
            Project home
          </p>
          <h1 className="text-[20px] font-semibold text-ink truncate">
            {activeProject.name}
          </h1>
          <p className="text-[12px] text-muted font-mono truncate mt-0.5">
            {activeProject.path}
          </p>
          <div className="flex items-center gap-2 mt-2">
            {activeProject.branch ? (
              <Badge tone="neutral">
                <GitBranch className="size-3" />
                {activeProject.branch}
              </Badge>
            ) : null}
            {activeProject.isGitRepo ? (
              <Badge tone="ok">git repo</Badge>
            ) : (
              <Badge tone="warn">not a git repo</Badge>
            )}
            {uncommitted != null && uncommitted > 0 ? (
              <Badge tone="warn">{uncommitted} uncommitted</Badge>
            ) : null}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Link
            to="/git-diff"
            className="inline-flex items-center justify-center gap-2 h-9 px-3 rounded-md border border-line bg-surface text-[13px] font-medium text-ink transition-colors hover:bg-surface-2"
          >
            <GitCompare className="size-4" />
            Review changes
          </Link>
          <Link to="/chat" className={startTaskClass}>
            <MessageSquare className="size-4" />
            Start a task
          </Link>
        </div>
      </div>

      {/* Project switcher */}
      <div
        className="flex gap-2 overflow-x-auto pb-1"
        role="group"
        aria-label="Projects"
      >
        {repositories.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setActiveProjectId(p.id)}
            aria-pressed={p.id === activeProjectId}
            className={cn(
              "shrink-0 text-left rounded-md border px-3 py-2 min-w-[180px] transition-colors",
              p.id === activeProjectId
                ? "border-accent bg-accent-soft"
                : "border-line bg-surface hover:bg-surface-2",
            )}
          >
            <span className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
              <StatusDot tone={p.exists ? "ok" : "danger"} />
              <span className="truncate">{p.name}</span>
            </span>
            <span className="block font-mono text-[11px] text-muted truncate mt-0.5">
              {p.branch ?? (p.isGitRepo ? "no branch" : "not a git repository")}
            </span>
          </button>
        ))}
        {generalProject ? (
          <button
            type="button"
            onClick={() => setActiveProjectId(generalProject.id)}
            aria-pressed={isGeneralWorkspace}
            className={cn(
              "shrink-0 text-left rounded-md border px-3 py-2 min-w-[180px] transition-colors",
              isGeneralWorkspace
                ? "border-accent bg-accent-soft"
                : "border-line bg-surface hover:bg-surface-2",
            )}
          >
            <span className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
              <StatusDot tone="neutral" />
              <span className="truncate">{generalProject.name}</span>
            </span>
            <span className="block font-mono text-[11px] text-muted truncate mt-0.5">
              general workspace
            </span>
          </button>
        ) : null}
      </div>

      {/* Operational counters */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat
          label="Agents running"
          value={loading ? "…" : String(runningAgents)}
        />
        <Stat
          label="Awaiting your review"
          value={loading ? "…" : String(awaitingReview)}
        />
        <Stat
          label="Uncommitted files"
          value={uncommitted == null ? "—" : String(uncommitted)}
        />
        <Stat
          label="Harnesses ready"
          value={
            harnesses.length ? `${readyHarnesses}/${harnesses.length}` : "—"
          }
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
        <div className="lg:col-span-2 space-y-4">
          {/* Recent work in this project */}
          <Card>
            <CardHeader
              eyebrow="This project"
              title="Recent work"
              actions={
                <Link
                  to="/kanban"
                  className="text-[12px] text-accent hover:underline"
                >
                  Open board
                </Link>
              }
            />
            {loading ? (
              <p className="px-4 py-6 text-[13px] text-muted">Loading…</p>
            ) : recent.length === 0 ? (
              <EmptyState
                icon={<MessageSquare />}
                title="No tasks in this project yet"
                description="Send the first instruction from chat — the agent runs against this working tree."
                className="py-8"
                action={
                  <Link to="/chat" className={startTaskClass}>
                    <MessageSquare className="size-4" />
                    Start a task
                  </Link>
                }
              />
            ) : (
              <ul className="divide-y divide-line">
                {recent.map((t) => (
                  <li key={t.id}>
                    <Link
                      to="/kanban"
                      className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface-2 transition-colors"
                    >
                      <Badge tone={STATUS_TONE[t.status]}>
                        {STATUS_LABEL[t.status]}
                      </Badge>
                      <span className="min-w-0 flex-1 truncate text-[13px] text-ink">
                        {t.title?.trim() || t.prompt}
                      </span>
                      <span
                        className="font-mono text-[11px] text-muted shrink-0"
                        data-numeric
                      >
                        {formatRelativeTime(t.updated_at)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* Canonical staged runs: verification tiers at a glance */}
          <Card>
            <CardHeader
              eyebrow="Verified pipeline"
              title="Staged runs"
              actions={
                <span className="text-[11px] text-muted">
                  tiers: verified › reviewed › unverified
                </span>
              }
            />
            {loading ? (
              <p className="px-4 py-6 text-[13px] text-muted">Loading…</p>
            ) : canonTasks.length === 0 ? (
              <EmptyState
                icon={<ShieldCheck />}
                title="No staged runs yet"
                description="Enable the staged pipeline in Settings → Loop and runs here will carry mechanical checks, an independent review, and a verification tier."
                className="py-8"
              />
            ) : (
              <ul className="divide-y divide-line">
                {canonTasks.slice(0, 8).map((t) => (
                  <li
                    key={t.id}
                    className="flex items-center gap-3 px-4 py-2.5"
                  >
                    <Badge tone={CANON_STATUS_TONE[t.status] ?? "neutral"}>
                      {t.status.replace("_", " ")}
                    </Badge>
                    <span className="min-w-0 flex-1 truncate text-[13px] text-ink">
                      {t.prompt}
                    </span>
                    {t.latest_tier ? (
                      <Badge tone={TIER_TONE[t.latest_tier] ?? "neutral"}>
                        {t.latest_tier}
                      </Badge>
                    ) : null}
                    <span
                      className="font-mono text-[11px] text-muted shrink-0"
                      data-numeric
                    >
                      {formatRelativeTime(t.updated_at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* Activity, demoted: context, not the hero */}
          {stats && stats.totals.runs > 0 ? (
            <Card>
              <CardHeader eyebrow="Context" title="Activity" />
              <ActivityHeatmap
                days={stats.days}
                periodDays={stats.periodDays}
              />
            </Card>
          ) : null}
        </div>

        <div className="space-y-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:pr-1">
          {/* Needs you: the queues that otherwise hide in other screens */}
          {pendingSoul > 0 || pendingApprovals > 0 || awaitingReview > 0 ? (
            <Card>
              <CardHeader eyebrow="Inbox" title="Needs you" />
              <ul className="divide-y divide-line">
                {pendingApprovals > 0 ? (
                  <li>
                    <Link
                      to="/permissions"
                      className="flex items-center gap-2 px-4 py-2.5 hover:bg-surface-2 transition-colors"
                    >
                      <span className="flex-1 text-[13px] text-ink">
                        Workflow approvals waiting
                      </span>
                      <Badge tone="warn">{pendingApprovals}</Badge>
                    </Link>
                  </li>
                ) : null}
                {pendingSoul > 0 ? (
                  <li>
                    <Link
                      to="/brain"
                      className="flex items-center gap-2 px-4 py-2.5 hover:bg-surface-2 transition-colors"
                    >
                      <span className="flex-1 text-[13px] text-ink">
                        Memory proposals to review
                      </span>
                      <Badge tone="warn">{pendingSoul}</Badge>
                    </Link>
                  </li>
                ) : null}
                {awaitingReview > 0 ? (
                  <li>
                    <Link
                      to="/logs"
                      className="flex items-center gap-2 px-4 py-2.5 hover:bg-surface-2 transition-colors"
                    >
                      <span className="flex-1 text-[13px] text-ink">
                        Staged runs awaiting review
                      </span>
                      <Badge tone="warn">{awaitingReview}</Badge>
                    </Link>
                  </li>
                ) : null}
              </ul>
            </Card>
          ) : null}

          {/* Live agents */}
          <Card>
            <CardHeader
              eyebrow="Right now"
              title="On the floor"
              actions={
                <Link
                  to="/office"
                  className="text-[12px] text-accent hover:underline"
                >
                  Open Office
                </Link>
              }
            />
            {loading ? (
              <p className="px-4 py-6 text-[13px] text-muted">Loading…</p>
            ) : agents.length === 0 ? (
              <EmptyState
                icon={<Building2 />}
                title="Nobody has clocked in"
                description="Agents appear once a task is running."
                className="py-8"
              />
            ) : (
              <ul className="divide-y divide-line">
                {agents.map((a) => (
                  <li
                    key={a.id}
                    className="flex items-center gap-3 px-4 py-2.5"
                  >
                    <StatusDot
                      tone={a.taskId ? "accent" : "neutral"}
                      pulse={!!a.taskId}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] text-ink truncate">
                        {a.name}
                        <span className="font-mono text-[11px] text-muted ml-1.5">
                          {a.harness}
                        </span>
                      </span>
                      {a.taskPrompt ? (
                        <span className="block text-[12px] text-muted truncate">
                          {a.taskPrompt}
                        </span>
                      ) : null}
                    </span>
                    <Badge tone={a.taskId ? "accent" : "neutral"}>
                      {a.phase}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* Working tree & harnesses */}
          <Card>
            <CardHeader
              eyebrow="This project"
              title="Working tree & harnesses"
            />
            <div className="p-4 flex flex-col gap-2">
              {git ? (
                <>
                  <Row label="Branch" value={git.branch ?? "unknown"} mono />
                  <Row label="Uncommitted" value={uncommitted ?? 0} />
                </>
              ) : (
                <p className="text-[13px] text-muted">
                  {activeProject.isGitRepo
                    ? "Could not read this repository."
                    : `${activeProject.name} isn't a git repository.`}
                </p>
              )}
            </div>
            <ul className="divide-y divide-line border-t border-line">
              {harnesses.length === 0 ? (
                <li className="px-4 py-3 text-[13px] text-muted">
                  Could not reach the server to check harnesses.
                </li>
              ) : (
                <>
                  {harnesses
                    .filter((h) => h.available)
                    .map((h) => (
                      <li
                        key={h.id}
                        className="flex items-center gap-2.5 px-4 py-2"
                      >
                        <StatusDot tone="ok" />
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13px] text-ink">
                            {h.id}
                          </span>
                          <span className="block font-mono text-[11px] text-muted truncate">
                            {h.version ?? "available"}
                          </span>
                        </span>
                      </li>
                    ))}
                  {harnesses.some((h) => !h.available) ? (
                    <li className="px-4 py-2.5">
                      <Link
                        to="/settings"
                        className="text-[11px] text-faint hover:text-accent transition-colors"
                      >
                        {harnesses.filter((h) => !h.available).length} not
                        installed — Settings → Harnesses
                      </Link>
                    </li>
                  ) : null}
                </>
              )}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-line bg-surface px-4 py-3">
      <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
        {label}
      </p>
      <p className="text-[20px] font-semibold text-ink mt-1" data-numeric>
        {value}
      </p>
    </div>
  );
}

function Row({
  label,
  value,
  mono,
}: {
  label: string;
  value: string | number;
  mono?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[13px] text-muted">{label}</span>
      <span
        className={cn("text-[13px] text-ink", mono && "font-mono text-[12px]")}
        data-numeric
      >
        {value}
      </span>
    </div>
  );
}
