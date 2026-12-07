import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Workflow } from "lucide-react";
import { Badge, Button, Input, Modal, SegmentedControl } from "./ui";
import { API } from "../lib/api";
import { useProjects } from "../state/ProjectContext";
import {
  quickDraft,
  resolveQuickCreate,
  type QuickMode,
} from "../intent/quickCreate";
import { ScheduleCard } from "../intent/cards/ScheduleCard";
import { TaskCard } from "../intent/cards/TaskCard";
import {
  autoLayout,
} from "../pages/workflow/autoLayout";
import {
  createWorkflow,
  sanitizeEdges,
  sanitizeNodes,
} from "../pages/workflow/api";
import {
  deriveWorkflowName,
  generateWorkflow,
} from "../pages/workflow/generateApi";
import type { HiveEdge, HiveNode } from "../pages/workflow/types";

/**
 * The quick-create bar: one input that becomes whatever you meant.
 *
 * Opened with Cmd+K, it is the chat composer's morphing, detached from the
 * conversation — for making a schedule, a task or a workflow without going
 * looking for the right page. The same words mean the same things here as
 * they do in the composer, because both use the same classifier.
 */

type Mode = QuickMode;

const MODES: Array<{ value: Mode; label: string }> = [
  { value: "auto", label: "Auto" },
  { value: "schedule", label: "Schedule" },
  { value: "task", label: "Task" },
  { value: "workflow", label: "Workflow" },
];

export function QuickCreate() {
  const { activeProjectId } = useProjects();
  const navigate = useNavigate();

  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [mode, setMode] = useState<Mode>("auto");
  const [cronEdit, setCronEdit] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    setText("");
    setMode("auto");
    setCronEdit(null);
    setError(null);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey && !e.ctrlKey) return;
      if (e.key.toLowerCase() !== "k") return;
      e.preventDefault();
      // Closing goes through the same door as the X, so the bar never
      // comes back holding the last thing that was typed in it.
      if (open) close();
      else setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
  }, [open]);

  // What the words mean, and what they would become.
  const resolved = useMemo(
    () => resolveQuickCreate(text, mode),
    [mode, text],
  );

  const draft = useMemo(
    () => quickDraft(text, resolved, cronEdit),
    [resolved, text, cronEdit],
  );

  const create = useCallback(async () => {
    if (busy) return;
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      if (resolved === "workflow") {
        if (!activeProjectId) throw new Error("Pick a project first.");
        const graph = await generateWorkflow({ description: text.trim() });
        const laid = autoLayout(
          graph.nodes as HiveNode[],
          graph.edges as HiveEdge[],
        );
        await createWorkflow({
          name: deriveWorkflowName(text.trim()),
          projectId: activeProjectId,
          nodes: sanitizeNodes(laid),
          edges: sanitizeEdges(graph.edges as HiveEdge[]),
        });
        close();
        navigate("/workflows");
        return;
      }

      if (!draft) return;
      if (draft.intent === "schedule") {
        if (!draft.committed) {
          setError("Give the schedule a cron expression first.");
          return;
        }
        await API.post("/api/schedules", {
          name: draft.title,
          cron_expression: draft.cron,
          project_id: activeProjectId,
        });
      } else {
        if (!activeProjectId) throw new Error("Pick a project first.");
        await API.post("/api/tasks", {
          projectId: activeProjectId,
          prompt: draft.title,
        });
      }
      close();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "That could not be created.",
      );
    } finally {
      setBusy(false);
    }
  }, [busy, text, resolved, draft, activeProjectId, close, navigate]);

  return (
    <Modal
      open={open}
      onClose={close}
      title="Quick create"
      description="Say what you want in one line. Enter creates it."
      width="md"
    >
      <div className="flex flex-col gap-3">
        <Input
          ref={inputRef}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setCronEdit(null);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey) return;
            e.preventDefault();
            void create();
          }}
          placeholder="every day at 9am run the report…"
          aria-label="What to create"
        />

        <SegmentedControl
          value={mode}
          onChange={(next) => {
            setMode(next);
            setCronEdit(null);
          }}
          options={MODES}
        />

        {resolved === "workflow" ? (
          <div className="rounded-lg border border-line bg-surface-2 px-3 py-2.5 flex items-center gap-2">
            <Badge tone="accent">
              <Workflow className="size-3" />
              Workflow
            </Badge>
            <span className="text-[13px] text-ink truncate flex-1 min-w-0">
              {text.trim() || "Describe the steps…"}
            </span>
            <Button
              size="sm"
              variant="primary"
              onClick={() => void create()}
              disabled={busy || !text.trim()}
            >
              {busy ? "Drafting…" : "Draft workflow"}
            </Button>
          </div>
        ) : draft ? (
          draft.intent === "schedule" ? (
            <ScheduleCard
              title={draft.title}
              cron={draft.cron}
              label={draft.label}
              committed={draft.committed}
              onCronChange={setCronEdit}
              onCreate={() => void create()}
              onDismiss={close}
              creating={busy}
              dismissLabel="Close"
            />
          ) : (
            <TaskCard
              title={draft.title}
              onCreate={() => void create()}
              onDismiss={close}
              creating={busy}
              disabledReason={activeProjectId ? null : "Pick a project first"}
              dismissLabel="Close"
            />
          )
        ) : (
          <p className="text-[12px] text-faint">
            Start typing — a schedule, a task or a workflow.
          </p>
        )}

        {error ? <p className="text-[12px] text-danger">{error}</p> : null}
      </div>
    </Modal>
  );
}
