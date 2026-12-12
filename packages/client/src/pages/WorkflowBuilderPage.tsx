import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  useReactFlow,
  type Connection,
  type EdgeChange,
  type NodeChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  GitBranch,
  LayoutGrid,
  ListChecks,
  Play,
  Plus,
  Redo2,
  Rocket,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import {
  Badge,
  Button,
  EmptyState,
  Field,
  IconButton,
  Modal,
  Textarea,
} from "../components/ui";
import { useProjects } from "../state/ProjectContext";
import { subscribeToEvents } from "../lib/api";
import { cn } from "../lib/cn";
import { Palette, PALETTE_DRAG_MIME } from "./workflow/Palette";
import { Inspector } from "./workflow/Inspector";
import { RunPanel } from "./workflow/RunPanel";
import {
  getRun,
  listRuns,
  startRun,
  type WorkflowRunRecord,
} from "./workflow/runsApi";
import { ScheduleModal, type WorkflowSchedule } from "./workflow/ScheduleModal";
import { API } from "../lib/api";
import { GenerateWorkflowDialog } from "./workflow/GenerateWorkflowDialog";
import { PublishAgentDialog } from "./workflow/PublishAgentDialog";
import type { GeneratedGraph } from "./workflow/generateApi";
import { nodeTypes } from "./workflow/nodes";
import { nodeDef } from "./workflow/nodeDefs";
import { autoLayout, needsRelayout } from "./workflow/autoLayout";
import { validateWorkflow } from "./workflow/validate";
import { runtimeByNode, withRunOverlay } from "./workflow/nodeSummary";
import type { NodeRuntimeInfo } from "./workflow/types";
import { useHistory } from "./workflow/useHistory";
import {
  createWorkflow,
  deleteWorkflow,
  listWorkflows,
  sanitizeEdges,
  sanitizeNodes,
  updateWorkflow,
} from "./workflow/api";
import type {
  HiveEdge,
  HiveNode,
  HiveNodeData,
  HiveNodeKind,
  WorkflowAgentManifest,
  WorkflowRecord,
} from "./workflow/types";
import "./workflow/flow.css";

type SaveState = "idle" | "saving" | "saved";

let nodeSeq = 0;
const nextNodeId = () =>
  `n${Date.now().toString(36)}${(nodeSeq++).toString(36)}`;

function WorkflowCanvas() {
  const { activeProject, activeProjectId } = useProjects();
  const { screenToFlowPosition, fitView } = useReactFlow();
  const { id: routeId } = useParams();
  const navigate = useNavigate();

  const [workflows, setWorkflows] = useState<WorkflowRecord[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(routeId ?? null);
  const [nodes, setNodes] = useState<HiveNode[]>([]);
  const [edges, setEdges] = useState<HiveEdge[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [loading, setLoading] = useState(true);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishedVersion, setPublishedVersion] = useState<number | null>(null);
  const [showIssues, setShowIssues] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [runOpen, setRunOpen] = useState(false);
  const [runActive, setRunActive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [runInputOpen, setRunInputOpen] = useState(false);
  const [runInput, setRunInput] = useState("");
  const [runError, setRunError] = useState<string | null>(null);
  const [scheduling, setScheduling] = useState(false);
  const [boundSchedule, setBoundSchedule] = useState<WorkflowSchedule | null>(
    null,
  );
  // Last-run overlay for the canvas cards, keyed by node id. Display-only:
  // it lives outside the graph state and never reaches the save path.
  const [runRuntime, setRunRuntime] = useState<Record<string, NodeRuntimeInfo>>(
    {},
  );
  const flowWrapRef = useRef<HTMLDivElement | null>(null);

  const history = useHistory<HiveNode, HiveEdge>();
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Suppresses autosave while we're loading a workflow into the canvas.
  const hydrating = useRef(false);
  /** Workflow id whose graph has been hydrated onto the canvas. */
  const hydratedForRef = useRef<string | null>(null);

  // Deep link: /workflows?workflow=<id>&run=<id> opens straight to a run
  // (used by "View run" on approval cards). Snapshotted on first render —
  // the params are stripped from the URL immediately, so later effects
  // read this ref instead of racing the URL cleanup.
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedRef = useRef<{
    workflow: string | null;
    run: string | null;
  } | null>(null);
  if (linkedRef.current === null) {
    const wf = searchParams.get("workflow");
    const run = searchParams.get("run");
    if (wf || run) linkedRef.current = { workflow: wf, run };
  }

  const current = workflows.find((w) => w.id === currentId) ?? null;
  const issues = useMemo(() => validateWorkflow(nodes, edges), [nodes, edges]);
  const displayNodes = useMemo(
    () => withRunOverlay(nodes, issues, runRuntime),
    [nodes, issues, runRuntime],
  );
  const selected = displayNodes.find((n) => n.id === selectedId) ?? null;
  // The workflow's own project (it may belong to another project than the
  // active one, e.g. opened from the catalog) — schedules bind to it.
  const workflowProjectId = current?.projectId ?? activeProjectId;
  const currentManifest = useMemo<WorkflowAgentManifest | null>(() => {
    const m = current?.manifest;
    if (!m) return null;
    if (typeof m === "string") {
      try {
        return JSON.parse(m) as WorkflowAgentManifest;
      } catch {
        return null;
      }
    }
    return m;
  }, [current]);
  // Edges light up as the run traverses them: running target edges animate,
  // completed paths stay accent, untouched branches dim while a run paints.
  const displayEdges = useMemo(
    () =>
      edges.map((e) => {
        const targetRt = runRuntime[e.target];
        const sourceRt = runRuntime[e.source];
        if (targetRt?.stepStatus === "running") {
          return {
            ...e,
            animated: true,
            style: { stroke: "var(--hive-accent)", strokeWidth: 2.25 },
          } as HiveEdge;
        }
        if (
          targetRt?.stepStatus === "success" ||
          sourceRt?.stepStatus === "success"
        ) {
          return {
            ...e,
            style: { stroke: "var(--hive-accent)", strokeWidth: 2 },
          } as HiveEdge;
        }
        if (Object.keys(runRuntime).length > 0 && !targetRt) {
          return { ...e, style: { opacity: 0.35 } } as HiveEdge;
        }
        return e;
      }),
    [edges, runRuntime],
  );

  /* ---------------- load ---------------- */

  /* eslint-disable react-hooks/set-state-in-effect -- loads server state into the canvas */
  useEffect(() => {
    if (!activeProjectId) {
      setWorkflows([]);
      setCurrentId(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const linked = linkedRef.current?.workflow;
    const targetId = routeId ?? linked;
    listWorkflows(activeProjectId)
      .then(async (list) => {
        if (cancelled) return;
        // A deep-linked run may belong to another project (or none) —
        // fetch it directly so the list contains it and the link lands.
        let merged = list;
        if (targetId && !list.some((w) => w.id === targetId)) {
          try {
            const wf = await API.get<WorkflowRecord>(
              `/api/workflows/${targetId}`,
            );
            if (!cancelled) merged = [...list, wf];
          } catch {
            // Deleted workflow — fall through to the plain list.
          }
        }
        if (cancelled) return;
        setWorkflows(merged);
        setCurrentId((prev) =>
          targetId && merged.some((w) => w.id === targetId)
            ? targetId
            : prev && merged.some((w) => w.id === prev)
              ? prev
              : (merged.find((w) => w.id === linked)?.id ??
                merged[0]?.id ??
                null),
        );
      })
      .catch(() => !cancelled && setWorkflows([]))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [activeProjectId, routeId]);

  // Hydration waits for the workflow record itself, not just its id: on
  // the fullscreen route currentId is known from the URL *before* the
  // list loads, and an effect keyed on the id alone ran once with
  // current=null, leaving the canvas permanently empty. The ref guard
  // keeps list updates (publish, autosave echoes) from re-clobbering
  // in-progress edits.
  useEffect(() => {
    if (!current || hydratedForRef.current === current.id) return;
    hydratedForRef.current = current.id;
    hydrating.current = true;
    const saved = current.nodes ?? [];
    // Graphs saved at the old card width overlap now; re-lay them out once
    // on load (the tidy-layout gaps match the new cards).
    setNodes(
      needsRelayout(saved) ? autoLayout(saved, current.edges ?? []) : saved,
    );
    setEdges(current.edges ?? []);
    setSelectedId(null);
    history.reset();
    // Let the state settle before autosave is allowed to fire again, then
    // frame the graph — imported/example workflows may sit far from the
    // origin the initial viewport assumes.
    const t = setTimeout(() => {
      hydrating.current = false;
      fitView({ padding: 0.2, duration: 300, maxZoom: 1 });
    }, 30);
    return () => clearTimeout(t);
    // history is a stable ref-backed API; re-running on it would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, fitView]);

  useEffect(() => {
    const wf = workflows.find((w) => w.id === currentId);
    setPublishedVersion(wf?.tool_enabled ? (wf.published_version ?? 1) : null);
  }, [currentId, workflows]);

  /* ---------------- run deep link ---------------- */

  useEffect(() => {
    // The load effect selects the linked workflow; this only opens the
    // run panel and strips the params so a refresh doesn't reopen a
    // stale run. Consumed once.
    const link = linkedRef.current;
    if (!link || loading) return;
    linkedRef.current = null;
    if (link.run) {
      setRunId(link.run);
      setRunOpen(true);
    }
    setSearchParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);
  /* eslint-enable react-hooks/set-state-in-effect */

  /* ---------------- canvas runtime overlay ---------------- */

  // Paints the latest run's per-step results onto the cards even when the
  // run panel is closed, so a node always shows how it last performed.
  useEffect(() => {
    if (!currentId) return;
    let cancelled = false;
    listRuns(currentId)
      .then(async (runs) => {
        const pick =
          runs.find((r) =>
            ["waiting_approval", "running", "queued"].includes(r.status),
          ) ?? runs[0];
        if (!pick || cancelled) return;
        const full = pick.steps
          ? pick
          : await getRun(pick.id).catch(() => pick);
        if (!cancelled && full.steps) setRunRuntime(runtimeByNode(full.steps));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [currentId]);

  const handleRunLoaded = useCallback((run: WorkflowRunRecord) => {
    setRunRuntime(runtimeByNode(run.steps ?? []));
  }, []);

  /* ---------------- autosave ---------------- */

  useEffect(() => {
    if (!currentId || hydrating.current) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    setSaveState("saving");
    saveTimer.current = setTimeout(() => {
      updateWorkflow(currentId, {
        nodes: sanitizeNodes(nodes),
        edges: sanitizeEdges(edges),
      })
        .then(() => {
          setSaveState("saved");
          setTimeout(() => setSaveState("idle"), 1600);
        })
        .catch(() => setSaveState("idle"));
    }, 700);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [nodes, edges, currentId]);

  /* ---------------- graph editing ---------------- */

  const snapshot = useCallback(() => ({ nodes, edges }), [nodes, edges]);

  const onNodesChange = useCallback((changes: NodeChange<HiveNode>[]) => {
    setNodes((nds) => applyNodeChanges(changes, nds));
  }, []);

  const onEdgesChange = useCallback((changes: EdgeChange<HiveEdge>[]) => {
    setEdges((eds) => applyEdgeChanges(changes, eds));
  }, []);

  const onConnect = useCallback(
    (connection: Connection) => {
      history.record(snapshot());
      setEdges((eds) =>
        addEdge(
          {
            ...connection,
            type: "smoothstep",
            data:
              connection.sourceHandle === "true" ||
              connection.sourceHandle === "false"
                ? { branch: connection.sourceHandle }
                : undefined,
            label:
              connection.sourceHandle === "true"
                ? "true"
                : connection.sourceHandle === "false"
                  ? "false"
                  : undefined,
          } as HiveEdge,
          eds,
        ),
      );
    },
    [history, snapshot],
  );

  const patchNode = useCallback((id: string, patch: Partial<HiveNodeData>) => {
    setNodes((nds) =>
      nds.map((n) =>
        n.id === id ? { ...n, data: { ...n.data, ...patch } } : n,
      ),
    );
  }, []);

  const removeNode = useCallback(
    (id: string) => {
      history.record(snapshot());
      setNodes((nds) => nds.filter((n) => n.id !== id));
      setEdges((eds) => eds.filter((e) => e.source !== id && e.target !== id));
      setSelectedId((s) => (s === id ? null : s));
    },
    [history, snapshot],
  );

  /** Click-to-add from the palette: drops the node near the viewport centre. */
  const addNodeAtCenter = useCallback(
    (kind: HiveNodeKind) => {
      const def = nodeDef(kind);
      const rect = flowWrapRef.current?.getBoundingClientRect();
      const center = rect
        ? screenToFlowPosition({
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
          })
        : { x: 240, y: 160 };
      const offset = (nodes.length % 6) * 36;
      history.record(snapshot());
      const node = {
        id: nextNodeId(),
        type: kind,
        position: { x: center.x - 140 + offset, y: center.y - 40 + offset },
        data: def.createData(),
      } as HiveNode;
      setNodes((nds) => [...nds, node]);
      setSelectedId(node.id);
      setRunOpen(false);
    },
    [screenToFlowPosition, history, snapshot, nodes.length],
  );

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const kind = event.dataTransfer.getData(
        PALETTE_DRAG_MIME,
      ) as HiveNodeKind;
      if (!kind) return;
      const def = nodeDef(kind);
      const position = screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });
      history.record(snapshot());
      const node = {
        id: nextNodeId(),
        type: kind,
        position: { x: position.x - 140, y: position.y - 40 },
        data: def.createData(),
      } as HiveNode;
      setNodes((nds) => [...nds, node]);
      setSelectedId(node.id);
    },
    [screenToFlowPosition, history, snapshot],
  );

  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }, []);

  const doAutoLayout = useCallback(() => {
    history.record(snapshot());
    setNodes((nds) => autoLayout(nds, edges));
  }, [edges, history, snapshot]);

  const doUndo = useCallback(() => {
    const prev = history.undo(snapshot());
    if (!prev) return;
    setNodes(prev.nodes);
    setEdges(prev.edges);
  }, [history, snapshot]);

  const doRedo = useCallback(() => {
    const next = history.redo(snapshot());
    if (!next) return;
    setNodes(next.nodes);
    setEdges(next.edges);
  }, [history, snapshot]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && /INPUT|TEXTAREA|SELECT/.test(target.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) doRedo();
        else doUndo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [doUndo, doRedo]);

  /* ---------------- workflow management ---------------- */

  async function handleDelete() {
    if (!currentId) return;
    await deleteWorkflow(currentId);
    setWorkflows((w) => w.filter((x) => x.id !== currentId));
    setCurrentId(null);
  }

  /**
   * Preview-then-apply. With a workflow open the dialog owns review, so
   * Apply is one undo step. From the empty state there is no canvas to
   * apply to — applying then must CREATE the workflow, or the accepted
   * graph is silently dropped (nodes state with no current workflow never
   * renders and never autosaves).
   */
  const handleApplyGenerated = useCallback(
    async (graph: GeneratedGraph, suggestedName: string) => {
      const nodes = graph.nodes as HiveNode[];
      const edges = graph.edges as HiveEdge[];
      const laid = autoLayout(nodes, edges);
      if (currentId) {
        history.record(snapshot());
        setNodes(laid);
        setEdges(edges);
        setSelectedId(null);
        // Applied nodes land on a fresh grid at the origin, routinely
        // outside the current viewport — without a refit Apply looks dead.
        window.setTimeout(() => {
          fitView({ padding: 0.2, duration: 400, maxZoom: 1 });
        }, 60);
        return;
      }
      if (!activeProjectId) {
        throw new Error("Pick a project first, then apply the workflow.");
      }
      const created = await createWorkflow({
        name: suggestedName,
        projectId: activeProjectId,
        nodes: sanitizeNodes(laid),
        edges: sanitizeEdges(edges),
      });
      setWorkflows((w) => [created, ...w]);
      setCurrentId(created.id);
      navigate(`/workflows/${created.id}`);
      // The hydration effect loads the created graph onto the canvas; refit
      // once it has committed so the new workflow is actually visible.
      window.setTimeout(() => {
        fitView({ padding: 0.2, duration: 400, maxZoom: 1 });
      }, 120);
    },
    [history, snapshot, fitView, currentId, activeProjectId, navigate],
  );

  const handleAgentChanged = useCallback(
    (
      version: number | null,
      manifest?: WorkflowAgentManifest,
      description?: string,
    ) => {
      setPublishedVersion(version);
      if (!currentId) return;
      setWorkflows((ws) =>
        ws.map((w) =>
          w.id === currentId
            ? {
                ...w,
                tool_enabled: version ? 1 : 0,
                published_version: version,
                ...(manifest ? { manifest } : {}),
                ...(description !== undefined ? { description } : {}),
              }
            : w,
        ),
      );
    },
    [currentId],
  );

  /* ---------------- run lifecycle ---------------- */

  const hasChatInput = useMemo(
    () => nodes.some((n) => n.type === "chatInput"),
    [nodes],
  );

  // Keeps the canvas overlay fresh while a run is live. Step events carry
  // status only, so the run is refetched to pick up outputs and durations
  // for the card footers; the panel polls independently.
  useEffect(() => {
    if (!currentId) return;
    return subscribeToEvents((type: string, data: unknown) => {
      if (
        type !== "workflow:run:step" &&
        type !== "workflow:run:started" &&
        type !== "workflow:run:finished"
      ) {
        return;
      }
      const d = data as {
        workflowId?: string;
        runId?: string;
      } | null;
      if (!d || d.workflowId !== currentId) return;
      if (type === "workflow:run:started") {
        setRunRuntime({});
        return;
      }
      if (d.runId) {
        void getRun(d.runId)
          .then((full) => {
            if (full.steps) setRunRuntime(runtimeByNode(full.steps));
          })
          .catch(() => {});
      }
    });
  }, [currentId]);

  async function doStartRun(input: string) {
    if (!currentId || starting) return;
    setStarting(true);
    setRunError(null);
    try {
      const run = await startRun(currentId, input);
      setRunId(run.id);
      setRunOpen(true);
    } catch (err) {
      setRunError(
        err instanceof Error ? err.message : "Could not start the run.",
      );
    } finally {
      setStarting(false);
    }
  }

  function handleRunClick() {
    setRunError(null);
    if (hasChatInput) {
      setRunInputOpen(true);
      return;
    }
    void doStartRun("");
  }

  /**
   * Opens the run panel without starting anything. `runId` only ever gets
   * set by doStartRun, so after a page remount there was no way back to a
   * run that was already in flight — an approval waiting on the other side
   * of a reload was unreachable from here. Prefer the run that still needs
   * a human; otherwise the most recent one.
   */
  async function handleRunsClick() {
    if (!currentId) return;
    setRunError(null);
    try {
      const runs = await listRuns(currentId);
      const pick =
        runs.find((r) =>
          ["waiting_approval", "running", "queued"].includes(r.status),
        ) ?? runs[0];
      if (!pick) {
        setRunError("This workflow has no runs yet.");
        return;
      }
      setRunId(pick.id);
      setRunOpen(true);
    } catch {
      setRunError("Could not load this workflow's runs.");
    }
  }

  const refreshBoundSchedule = useCallback(async () => {
    if (!currentId) {
      setBoundSchedule(null);
      return;
    }
    try {
      // Unfiltered: schedules created before project scoping have a null
      // project_id, and this workflow's binding must still be found.
      const data = await API.get<{ schedules: WorkflowSchedule[] }>(
        `/api/schedules`,
      );
      setBoundSchedule(
        data.schedules.find((s) => s.workflow_id === currentId) ?? null,
      );
    } catch {
      setBoundSchedule(null);
    }
  }, [currentId]);

  useEffect(() => {
    // Loads server state into the header indicator.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refreshBoundSchedule();
  }, [refreshBoundSchedule]);

  /* ---------------- render ---------------- */

  if (!activeProject) {
    return (
      <div className="p-6 h-full flex flex-col bg-bg">
        <EmptyState
          icon={<GitBranch />}
          title="No project selected"
          description="Pick a project in Hive, then open its workflows."
          action={
            <Button onClick={() => navigate("/workflows")}>
              <ArrowLeft className="size-4" /> All workflows
            </Button>
          }
        />
      </div>
    );
  }

  const errorCount = issues.filter((i) => i.severity === "error").length;

  return (
    <div className="h-full flex flex-col min-w-0 bg-bg">
      {loading ? (
        <div className="flex-1 flex items-center justify-center text-[13px] text-muted">
          Loading workflow…
        </div>
      ) : !current ? (
        <div className="flex-1 flex flex-col">
          <EmptyState
            icon={<GitBranch />}
            title="Workflow not found"
            description="This workflow may have been deleted, or it belongs to another project."
            action={
              <div className="flex items-center gap-2">
                <Button onClick={() => navigate("/workflows")}>
                  <ArrowLeft className="size-4" /> All workflows
                </Button>
                <Button variant="primary" onClick={() => setGenerating(true)}>
                  <Sparkles className="size-4" /> Describe with AI
                </Button>
              </div>
            }
          />
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex relative">
          {/* Slim icon rail; the palette opens as a flyout over the canvas
              instead of permanently eating 288px of it. */}
          <div className="w-14 shrink-0 border-r border-line bg-surface flex flex-col items-center py-3 gap-2 z-30">
            <IconButton
              onClick={() => navigate("/workflows")}
              aria-label="Back to all workflows"
              title="All workflows"
              className="h-9 w-9"
            >
              <ArrowLeft className="size-4" />
            </IconButton>
            <IconButton
              onClick={() => setPaletteOpen((o) => !o)}
              aria-label="Toggle node palette"
              title="Add a step"
              aria-pressed={paletteOpen}
              className={cn(
                "h-9 w-9",
                paletteOpen && "bg-accent-soft text-accent",
              )}
            >
              <Plus className="size-4" />
            </IconButton>
            <IconButton
              onClick={() => setGenerating(true)}
              aria-label="Generate workflow with AI"
              title="Generate with AI"
              className="hive-ai-glow h-9 w-9"
            >
              <Sparkles className="size-4" />
            </IconButton>
          </div>
          {paletteOpen ? (
            <div className="absolute left-14 top-0 bottom-0 w-72 z-40 border-r border-line bg-surface shadow-pop overflow-hidden flex flex-col min-h-0">
              <Palette onAdd={addNodeAtCenter} />
            </div>
          ) : null}

          <div
            ref={flowWrapRef}
            className="flex-1 min-w-0 relative"
            onDrop={onDrop}
            onDragOver={onDragOver}
          >
            {/* Floating toolbar pill: the old 8-control header row, condensed
                over the canvas so the graph keeps the full viewport. */}
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 rounded-lg border border-line bg-surface shadow-card px-2.5 py-1.5 max-w-[calc(100%-240px)]">
              <span className="text-[13px] font-semibold text-ink truncate max-w-[180px]">
                {current.name}
              </span>
              {saveState !== "idle" ? (
                <span className="text-[11px] text-faint shrink-0">
                  {saveState === "saving" ? "Saving…" : "Saved"}
                </span>
              ) : null}
              {issues.length > 0 ? (
                <button
                  onClick={() => {
                    setShowIssues(true);
                    setRunOpen(false);
                  }}
                  aria-label="Show workflow issues"
                  className="shrink-0"
                >
                  <Badge tone={errorCount > 0 ? "danger" : "warn"}>
                    {errorCount > 0
                      ? `${errorCount} err`
                      : `${issues.length} hint${issues.length === 1 ? "" : "s"}`}
                  </Badge>
                </button>
              ) : null}
              <span
                className="w-px h-5 bg-line mx-0.5 shrink-0"
                aria-hidden="true"
              />
              <Button
                size="sm"
                onClick={() => void handleRunsClick()}
                aria-label="Open run history and approvals"
              >
                <ListChecks className="size-3.5" />
                Runs
                {runActive ? (
                  <span
                    className="size-1.5 rounded-full bg-accent shrink-0"
                    aria-label="Run live"
                  />
                ) : null}
              </Button>
              <Button
                size="sm"
                onClick={() => setScheduling(true)}
                aria-label="Schedule workflow"
              >
                <CalendarClock className="size-3.5" />
                {boundSchedule ? "Scheduled" : "Schedule"}
                {boundSchedule ? (
                  <span
                    className="size-1.5 rounded-full bg-ok shrink-0"
                    aria-hidden="true"
                  />
                ) : null}
              </Button>
              <Button
                size="sm"
                variant={publishedVersion ? "default" : "primary"}
                onClick={() => setPublishing(true)}
                aria-label="Publish as chat agent"
                title="Publish as a chat agent"
              >
                <Rocket className="size-3.5" />
                {publishedVersion ? `Agent v${publishedVersion}` : "Publish"}
              </Button>
              <Button
                size="sm"
                variant="primary"
                onClick={handleRunClick}
                disabled={starting || runActive}
                aria-label="Run workflow"
              >
                <Play className="size-3.5" />
                {starting ? "Starting…" : runActive ? "Running…" : "Run"}
              </Button>
            </div>
            <div className="absolute top-3 left-3 z-10 flex items-center gap-1.5">
              <div className="flex items-center gap-0.5 p-0.5 bg-surface border border-line rounded-md shadow-card">
                <IconButton
                  size="sm"
                  onClick={doUndo}
                  disabled={!history.canUndo}
                  aria-label="Undo"
                >
                  <Undo2 className="size-3.5" />
                </IconButton>
                <IconButton
                  size="sm"
                  onClick={doRedo}
                  disabled={!history.canRedo}
                  aria-label="Redo"
                >
                  <Redo2 className="size-3.5" />
                </IconButton>
                <IconButton
                  size="sm"
                  onClick={doAutoLayout}
                  aria-label="Tidy layout"
                >
                  <LayoutGrid className="size-3.5" />
                </IconButton>
              </div>
              <IconButton
                size="sm"
                variant="danger"
                onClick={handleDelete}
                aria-label="Delete workflow"
                className="bg-surface border-line shadow-card"
              >
                <Trash2 className="size-3.5" />
              </IconButton>
            </div>

            {issues.length > 0 && showIssues ? (
              <div className="absolute bottom-3 left-3 z-10 w-80 bg-surface border border-line rounded-lg shadow-pop overflow-hidden">
                <button
                  onClick={() => setShowIssues(false)}
                  className="w-full flex items-center gap-2 px-3 py-2 border-b border-line hover:bg-surface-2 transition-colors"
                >
                  <AlertTriangle
                    className={cn(
                      "size-3.5",
                      errorCount ? "text-danger" : "text-warn",
                    )}
                  />
                  <span className="text-[12px] font-medium text-ink">
                    {errorCount > 0
                      ? `${errorCount} problem${errorCount === 1 ? "" : "s"} to fix`
                      : `${issues.length} suggestion${issues.length === 1 ? "" : "s"}`}
                  </span>
                  <span className="ml-auto text-[11px] text-faint">Hide</span>
                </button>
                <ul className="max-h-40 overflow-y-auto py-1">
                  {issues.map((issue) => (
                    <li key={issue.id}>
                      <button
                        onClick={() => {
                          if (issue.nodeId) {
                            setSelectedId(issue.nodeId);
                            setRunOpen(false);
                          }
                        }}
                        disabled={!issue.nodeId}
                        className={cn(
                          "w-full px-3 py-1.5 text-[12px] text-muted flex items-start gap-2 text-left",
                          issue.nodeId && "hover:bg-surface-2 hover:text-ink",
                        )}
                      >
                        <Badge
                          tone={issue.severity === "error" ? "danger" : "warn"}
                        >
                          {issue.severity}
                        </Badge>
                        <span className="min-w-0">{issue.message}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {issues.length > 0 && !showIssues ? (
              <button
                onClick={() => setShowIssues(true)}
                className="absolute bottom-3 left-3 z-10 flex items-center gap-1.5 px-2.5 py-1.5 bg-surface border border-line rounded-md shadow-card text-[12px] text-muted hover:text-ink"
              >
                <AlertTriangle
                  className={cn(
                    "size-3.5",
                    errorCount ? "text-danger" : "text-warn",
                  )}
                />
                {issues.length}
              </button>
            ) : null}

            <ReactFlow
              nodes={displayNodes}
              edges={displayEdges}
              nodeTypes={nodeTypes}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onNodeDragStart={() => history.record(snapshot())}
              onSelectionChange={({ nodes: sel }) =>
                setSelectedId(sel.length === 1 ? sel[0].id : null)
              }
              defaultEdgeOptions={{ type: "smoothstep" }}
              className="hive-flow"
              snapToGrid
              snapGrid={[16, 16]}
              fitView
              // Without a max, fitView zooms a two-node graph to 2x and the
              // cards render enormous.
              fitViewOptions={{ padding: 0.35, maxZoom: 1 }}
              minZoom={0.2}
              maxZoom={1.75}
              proOptions={{ hideAttribution: true }}
              deleteKeyCode={["Backspace", "Delete"]}
            >
              <Background
                variant={BackgroundVariant.Dots}
                gap={16}
                size={1}
                color="var(--hive-border)"
              />
              <Controls showInteractive={false} />
              <MiniMap
                pannable
                zoomable
                maskColor="var(--hive-accent-soft)"
                bgColor="var(--hive-surface-2)"
                nodeColor="var(--hive-border-strong)"
                nodeStrokeWidth={0}
              />
            </ReactFlow>
          </div>

          {/* Inspector drawer: exists only while a node is selected, so
              the canvas keeps the full width the rest of the time. */}
          {selected && !runOpen ? (
            <div className="absolute right-0 top-0 bottom-0 w-[400px] max-w-[92vw] z-40 border-l border-line bg-surface shadow-pop flex flex-col min-h-0">
              <div className="flex items-center justify-end px-1.5 py-1 border-b border-line shrink-0">
                <IconButton
                  size="sm"
                  onClick={() => setSelectedId(null)}
                  aria-label="Close inspector"
                >
                  <X className="size-3.5" />
                </IconButton>
              </div>
              <div className="flex-1 min-h-0 overflow-hidden">
                <Inspector
                  node={selected}
                  onChange={patchNode}
                  onDelete={removeNode}
                />
              </div>
            </div>
          ) : null}

          {/* Run drawer along the bottom: the graph stays visible above
              it, painting steps as they execute. */}
          {runOpen && current ? (
            <div className="absolute inset-x-0 bottom-0 h-[46%] z-30 border-t border-line bg-surface shadow-pop flex flex-col min-h-0">
              <RunPanel
                workflowId={current.id}
                runId={runId}
                onClose={() => setRunOpen(false)}
                onRunningChange={setRunActive}
                onRunLoaded={handleRunLoaded}
                onSelectStep={(nodeId) => setSelectedId(nodeId)}
              />
            </div>
          ) : null}
        </div>
      )}

      {runError ? (
        <div className="px-6 pb-3 -mt-2">
          <p className="text-[12px] text-danger" role="alert">
            {runError}
          </p>
        </div>
      ) : null}

      <GenerateWorkflowDialog
        open={generating}
        onClose={() => setGenerating(false)}
        onApply={handleApplyGenerated}
      />

      {current ? (
        <ScheduleModal
          open={scheduling}
          workflowId={current.id}
          workflowName={current.name}
          projectId={workflowProjectId}
          existing={boundSchedule}
          onClose={() => setScheduling(false)}
          onSaved={() => {
            setScheduling(false);
            void refreshBoundSchedule();
          }}
          onDeleted={() => {
            setScheduling(false);
            void refreshBoundSchedule();
          }}
        />
      ) : null}

      <Modal
        open={runInputOpen}
        onClose={() => setRunInputOpen(false)}
        title="Run workflow"
        description="This workflow starts with a chat message. What should it say?"
        footer={
          <>
            <Button onClick={() => setRunInputOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              onClick={() => {
                setRunInputOpen(false);
                void doStartRun(runInput);
              }}
              disabled={starting}
            >
              {starting ? "Starting…" : "Start run"}
            </Button>
          </>
        }
      >
        <Field label="Opening message">
          {(id) => (
            <Textarea
              id={id}
              rows={3}
              value={runInput}
              onChange={(e) => setRunInput(e.target.value)}
              placeholder="What should this run work on?"
              autoFocus
            />
          )}
        </Field>
      </Modal>

      {current && publishing ? (
        <PublishAgentDialog
          open={publishing}
          workflowId={current.id}
          workflowName={current.name}
          publishedVersion={publishedVersion}
          initialDescription={current.description}
          initialManifest={currentManifest}
          onClose={() => setPublishing(false)}
          onChanged={handleAgentChanged}
        />
      ) : null}
    </div>
  );
}

export function WorkflowBuilderPage() {
  return (
    <ReactFlowProvider>
      <WorkflowCanvas />
    </ReactFlowProvider>
  );
}
