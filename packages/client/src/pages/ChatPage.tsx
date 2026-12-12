import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router-dom";
import {
  Bot,
  FileText,
  FolderGit2,
  Globe,
  MessageSquare,
  Paperclip,
  Plus,
  RotateCcw,
  Send,
  Trash2,
  Wand2,
  Workflow,
  X,
  Waypoints,
} from "lucide-react";
import {
  Badge,
  Button,
  EmptyState,
  Field,
  IconButton,
  Input,
  Select,
  StatusDot,
  Textarea,
} from "../components/ui";
import { useChat, type ChatMessage } from "../state/ChatContext";
import { useLogs } from "../state/LogsContext";
import { useProjects } from "../state/ProjectContext";
import { ModelPicker } from "./chat/ModelPicker";
import { useRoutingPreview } from "./chat/routingPreview";
import { draftFor, isCronShaped, type CardDraft } from "../intent/draft";
import { keyAction, dismiss, dismissalAfterEdit } from "../intent/state";
import { ScheduleCard } from "../intent/cards/ScheduleCard";
import { TaskCard } from "../intent/cards/TaskCard";
import { HARNESS_LABELS, type HarnessId } from "./settings/types";
import { ActivityTrail } from "./chat/ActivityTrail";
import { SoulSuggestions } from "./chat/SoulSuggestions";
import { PermissionPane } from "./chat/PermissionPane";
import { useAttachments } from "./chat/useAttachments";
import { Markdown } from "../components/Markdown";
import type { WorkflowAgentRecord } from "./workflow/types";
import { cn } from "../lib/cn";
import { API } from "../lib/api";

/*
  Openers differ by scope. Pointed at a repository the useful suggestion
  is a change to that code; in the General workspace there is no code to
  point at, so they are questions instead — which is the whole reason
  that scope exists.
*/
const PROJECT_EXAMPLES = [
  "Add tests for the router's keyword matching",
  "Explain how the loop engine decides to retry",
  "Rename detectFilesChanged to listChangedFiles across the server",
];

const GENERAL_EXAMPLES = [
  "Explain the difference between rebase and merge",
  "Write a cron expression for every weekday at 18:00",
  "Draft a shell script that prunes Docker images older than a week",
];

/**
 * Draft text and scroll offset are per session and only interesting while
 * the app is open, so they live here rather than in the persisted store —
 * but outside the component, so switching pages doesn't wipe them.
 */
const drafts = new Map<string, string>();
const scrollOffsets = new Map<string, number>();

export function ChatPage() {
  const {
    sessions,
    activeSession,
    runs,
    selection,
    setSelection,
    selectSession,
    newSession,
    deleteSession,
    send,
    startWorkflowAgent,
  } = useChat();
  const { focusTrace } = useLogs();
  const { activeProject, activeProjectId, isGeneralWorkspace } = useProjects();
  const navigate = useNavigate();

  const examples = isGeneralWorkspace ? GENERAL_EXAMPLES : PROJECT_EXAMPLES;

  const activeId = activeSession?.id ?? null;
  const run = activeId ? (runs[activeId] ?? null) : null;
  const sending = Boolean(run);

  const [input, setInput] = useState(() =>
    activeId ? (drafts.get(activeId) ?? "") : "",
  );
  const files = useAttachments();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [agents, setAgents] = useState<WorkflowAgentRecord[]>([]);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [pendingAgent, setPendingAgent] = useState<{
    agent: WorkflowAgentRecord;
    values: Record<string, string>;
  } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastSessionRef = useRef<string | null>(activeId);

  // Swapping sessions swaps drafts with them.
  useEffect(() => {
    if (lastSessionRef.current === activeId) return;
    const previous = lastSessionRef.current;
    if (previous) drafts.set(previous, input);
    lastSessionRef.current = activeId;
    setInput(activeId ? (drafts.get(activeId) ?? "") : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  const updateInput = useCallback(
    (value: string) => {
      setInput(value);
      if (activeId) drafts.set(activeId, value);
    },
    [activeId],
  );

  // Every published workflow agent, across projects — a solo user's
  // agents are theirs everywhere; the picker labels each one's project.
  useEffect(() => {
    let cancelled = false;
    API.get<{ agents: WorkflowAgentRecord[] }>(`/api/workflows/agents`)
      .then((d) => {
        if (!cancelled) setAgents(d.agents);
      })
      .catch(() => {
        if (!cancelled) setAgents([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const pendingAgentValid =
    !pendingAgent ||
    pendingAgent.agent.manifest.inputs.every(
      (inp) =>
        !inp.required ||
        (pendingAgent.values[inp.name]?.trim() ?? "").length > 0,
    );

  function composeAgentInput(
    agent: WorkflowAgentRecord,
    values: Record<string, string>,
  ): string {
    const parts = agent.manifest.inputs
      .map((inp) => {
        const raw = values[inp.name] ?? "";
        const value =
          inp.type === "boolean" ? (raw === "true" ? "yes" : "no") : raw.trim();
        return { inp, value };
      })
      .filter(({ value }) => value.length > 0);
    if (parts.length === 1 && agent.manifest.inputs.length === 1) {
      return parts[0].value;
    }
    return parts.map(({ inp, value }) => `${inp.label}: ${value}`).join("\n");
  }

  function pickAgent(agent: WorkflowAgentRecord) {
    const values: Record<string, string> = {};
    for (const inp of agent.manifest.inputs) {
      values[inp.name] =
        inp.default ??
        (inp.type === "boolean"
          ? "false"
          : inp.type === "select"
            ? (inp.options?.[0] ?? "")
            : "");
    }
    setPendingAgent({ agent, values });
    setAgentsOpen(false);
  }

  // Restore where the reader was before they left the page; new messages
  // still pin the view to the bottom.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !activeId) return;
    const saved = scrollOffsets.get(activeId);
    el.scrollTop = saved ?? el.scrollHeight;
  }, [activeId]);

  const messageCount = activeSession?.messages.length ?? 0;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    if (nearBottom) el.scrollTo({ top: el.scrollHeight });
  }, [messageCount, run?.progress]);

  // Only worth guessing when the user has not already chosen an agent.
  const routingPreview = useRoutingPreview(
    input,
    activeProjectId,
    selection === "",
  );

  /* ------------------------------------------------------------------ */
  /* The card the sentence is asking for                                 */
  /* ------------------------------------------------------------------ */

  // What the text says it wants, before the user has touched anything.
  const baseDraft = useMemo(() => draftFor(input), [input]);
  // A cron expression the user has typed by hand, for the sentence it was
  // typed against. Editing the sentence drops it.
  const [cronEdit, setCronEdit] = useState<{
    for: string;
    cron: string;
  } | null>(null);
  // The sentence the user has dismissed with Escape.
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [cardNotice, setCardNotice] = useState<string | null>(null);
  const [cardError, setCardError] = useState<string | null>(null);

  const draft = useMemo<CardDraft | null>(() => {
    // Escape drops the card, and it stays dropped while the same sentence
    // is being written — otherwise the next keystroke would bring it
    // straight back and the key would have meant nothing.
    const dismissedHere = dismissalAfterEdit(dismissed, input) !== null;
    if (!baseDraft || dismissedHere) return null;
    if (baseDraft.intent !== "schedule" || cronEdit?.for !== input) {
      return baseDraft;
    }
    const cron = cronEdit.cron.trim();
    return { ...baseDraft, cron, committed: isCronShaped(cron) };
  }, [baseDraft, cronEdit, dismissed, input]);

  const createCard = useCallback(async () => {
    if (!draft || creating) return;
    setCreating(true);
    setCardError(null);
    setCardNotice(null);
    try {
      if (draft.intent === "schedule") {
        await API.post("/api/schedules", {
          name: draft.title,
          cron_expression: draft.cron,
          project_id: activeProjectId,
        });
        setCardNotice(`Schedule “${draft.title}” created.`);
      } else {
        if (!activeProjectId) throw new Error("Pick a project first.");
        await API.post("/api/tasks", {
          projectId: activeProjectId,
          prompt: draft.title,
        });
        setCardNotice(`Task “${draft.title}” added to the board.`);
      }
      updateInput("");
      setCronEdit(null);
      setDismissed(null);
    } catch (err) {
      setCardError(
        err instanceof Error ? err.message : "That card could not be made.",
      );
    } finally {
      setCreating(false);
    }
  }, [draft, creating, activeProjectId, updateInput]);

  const submit = useCallback(() => {
    if (sending) return;
    // A published workflow agent takes the turn instead of a harness:
    // its run streams back as a workflow card in the conversation.
    if (pendingAgent) {
      if (!pendingAgentValid) return;
      const composed = composeAgentInput(
        pendingAgent.agent,
        pendingAgent.values,
      );
      const displayText =
        composed.trim() || input.trim() || pendingAgent.agent.name;
      const call = {
        workflowId: pendingAgent.agent.id,
        workflowName: pendingAgent.agent.name,
        displayText,
        input: composed,
        sessionId: activeId ?? undefined,
      };
      setPendingAgent(null);
      updateInput("");
      files.clear();
      void startWorkflowAgent(call);
      return;
    }
    // An image on its own is a message — "what is wrong here?" with a
    // screenshot needs no accompanying sentence.
    if (!input.trim() && files.attachments.length === 0) return;
    const text = input;
    const sent = files.attachments.map(({ id, name, mimeType, size }) => ({
      id,
      name,
      mimeType,
      size,
    }));
    updateInput("");
    files.clear();
    void send(text, activeId ?? undefined, sent);
  }, [
    input,
    sending,
    updateInput,
    send,
    activeId,
    files,
    pendingAgent,
    pendingAgentValid,
    startWorkflowAgent,
  ]);

  const retry = useCallback(
    (index: number) => {
      const prior = activeSession?.messages[index - 1];
      if (prior?.role === "user")
        void send(prior.content, activeId ?? undefined);
    },
    [activeSession, send, activeId],
  );

  const openTrace = useCallback(
    (taskId: string) => {
      focusTrace(taskId);
      navigate("/logs");
    },
    [focusTrace, navigate],
  );

  return (
    <div className="h-full flex">
      {/* Sessions */}
      <aside className="w-64 shrink-0 border-r border-line bg-surface flex flex-col">
        <div className="p-2 border-b border-line flex flex-col gap-2">
          <Button
            variant="primary"
            className="w-full"
            onClick={() => newSession()}
          >
            <Plus className="size-4" />
            New chat
          </Button>
          {/* Conversations never cross scopes, so which one you are in is
              the single most important thing this list needs to say. */}
          <div
            className="flex items-center gap-1.5 px-1 min-w-0"
            title={activeProject?.path ?? undefined}
          >
            {isGeneralWorkspace ? (
              <Globe className="size-3 text-accent shrink-0" />
            ) : (
              <FolderGit2 className="size-3 text-faint shrink-0" />
            )}
            <span className="eyebrow truncate">
              {activeProject?.name ?? "No scope"}
            </span>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-2 flex flex-col gap-0.5">
          {sessions.length === 0 ? (
            <p className="px-2 py-3 text-[12px] text-faint">
              {isGeneralWorkspace
                ? "No general conversations yet."
                : "No conversations in this project yet."}
            </p>
          ) : null}
          {sessions.map((s) => {
            const busy = Boolean(runs[s.id]);
            return (
              <div
                key={s.id}
                className={cn(
                  "group w-full flex items-start gap-2 px-2 py-2 rounded-md transition-colors",
                  s.id === activeId
                    ? "bg-accent-soft text-ink"
                    : "text-muted hover:bg-surface-2 hover:text-ink",
                )}
              >
                <button
                  onClick={() => selectSession(s.id)}
                  className="flex-1 min-w-0 flex items-start gap-2 text-left"
                >
                  {busy ? (
                    <span className="mt-1">
                      <StatusDot tone="accent" pulse />
                    </span>
                  ) : (
                    <MessageSquare
                      className={cn(
                        "size-3.5 shrink-0 mt-0.5",
                        s.id === activeId ? "text-accent" : "text-faint",
                      )}
                    />
                  )}
                  <span className="min-w-0">
                    <span className="block text-[13px] truncate">{s.name}</span>
                    <span className="block font-mono text-[10px] text-faint">
                      {busy
                        ? "running…"
                        : `${s.messages.length} ${
                            s.messages.length === 1 ? "message" : "messages"
                          }`}
                    </span>
                  </span>
                </button>
                <button
                  onClick={() => deleteSession(s.id)}
                  className="opacity-0 group-hover:opacity-100 text-faint hover:text-danger transition-opacity"
                  aria-label={`Delete ${s.name}`}
                  disabled={busy}
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            );
          })}
        </div>
        {/* Second Brain suggestions stay with the session list. The panel
            is collapsible with a pending-count badge, and the cards wrap,
            so a full review queue no longer floods or overlaps here. */}
        <div className="border-t border-line p-2 max-h-72 overflow-y-auto">
          <SoulSuggestions projectId={activeProject?.id ?? null} />
        </div>
      </aside>

      {/* Conversation */}
      <div className="flex-1 min-w-0 flex flex-col">
        <div
          ref={scrollRef}
          onScroll={(e) => {
            if (activeId)
              scrollOffsets.set(activeId, e.currentTarget.scrollTop);
          }}
          className="flex-1 overflow-y-auto"
        >
          {!activeSession || activeSession.messages.length === 0 ? (
            <EmptyState
              icon={isGeneralWorkspace ? <Globe /> : <MessageSquare />}
              title={
                isGeneralWorkspace ? "Ask anything" : "Put the swarm to work"
              }
              description={
                isGeneralWorkspace
                  ? "This scope belongs to no repository, so nothing you ask here can touch your projects. Good for questions, scratch scripts and working something out."
                  : "Describe a change and Hive picks the right agent for it, then runs until it succeeds."
              }
              action={
                <div className="flex flex-col gap-1.5 items-stretch max-w-md">
                  {examples.map((e) => (
                    <button
                      key={e}
                      onClick={() => void send(e, activeId ?? undefined)}
                      className="text-left text-[13px] text-muted px-3 py-2 rounded-md border border-line hover:border-line-strong hover:text-ink hover:bg-surface-2 transition-colors"
                    >
                      {e}
                    </button>
                  ))}
                </div>
              }
            />
          ) : (
            <div className="max-w-3xl mx-auto px-6 py-6 flex flex-col gap-4">
              {activeSession.messages.map((m, i) => (
                <Message
                  key={m.id}
                  message={m}
                  onRetry={() => retry(i)}
                  onOpenTrace={openTrace}
                />
              ))}
              {run ? (
                <div className="flex flex-col gap-2 items-start">
                  <div className="flex items-center gap-2 text-[13px] text-muted">
                    <StatusDot tone="accent" pulse />
                    {run.progress}
                    <span className="font-mono text-[11px] text-faint">
                      keeps running if you switch pages
                    </span>
                  </div>
                  {/* What it is doing right now, not just that it is busy. */}
                  <ActivityTrail events={run.activity} live />
                </div>
              ) : null}
            </div>
          )}
        </div>

        {/* Composer */}
        <div className="border-t border-line bg-surface px-6 py-3">
          <div className="max-w-3xl mx-auto flex flex-col gap-2">
            {/* Destructive-command approvals for this chat, inline where
                the run is watched — approving re-runs the task with the
                command allowed. Keyed by session so a switch never shows
                the old chat's requests. */}
            {agentsOpen ? (
              <div className="rounded-lg border border-line bg-surface shadow-card overflow-hidden">
                <div className="px-3 py-2 border-b border-line eyebrow">
                  Workflow agents
                </div>
                {agents.length === 0 ? (
                  <p className="px-3 py-2.5 text-[12px] text-muted">
                    No published workflow agents for this project yet — publish
                    one from the Workflows builder and it shows up here.
                  </p>
                ) : (
                  <ul className="max-h-56 overflow-y-auto">
                    {agents.map((a) => (
                      <li key={a.id}>
                        <button
                          onClick={() => pickAgent(a)}
                          disabled={sending}
                          className="w-full text-left px-3 py-2 hover:bg-surface-2 transition-colors disabled:opacity-50"
                        >
                          <span className="flex items-center gap-2 text-[13px] font-medium text-ink">
                            <Bot className="size-3.5 text-accent shrink-0" />
                            <span className="truncate">{a.name}</span>
                            <Badge tone="ok">v{a.publishedVersion ?? 1}</Badge>
                            {a.projectName ? (
                              <span className="text-[10px] text-faint truncate">
                                {a.projectName}
                              </span>
                            ) : null}
                          </span>
                          {a.description ? (
                            <span className="block text-[11.5px] text-muted leading-snug mt-0.5 line-clamp-2">
                              {a.description}
                            </span>
                          ) : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
            {pendingAgent ? (
              <div className="rounded-lg border border-accent-line bg-accent-soft/50 px-3 py-2.5 flex flex-col gap-2.5">
                <div className="flex items-center gap-2">
                  <Bot className="size-4 text-accent shrink-0" />
                  <span className="text-[13px] font-medium text-ink truncate">
                    {pendingAgent.agent.name}
                  </span>
                  <Badge tone="ok">
                    agent v{pendingAgent.agent.publishedVersion ?? 1}
                  </Badge>
                  <span className="ml-auto">
                    <IconButton
                      size="sm"
                      variant="ghost"
                      onClick={() => setPendingAgent(null)}
                      aria-label="Cancel workflow agent"
                      disabled={sending}
                    >
                      <X className="size-3.5" />
                    </IconButton>
                  </span>
                </div>
                {pendingAgent.agent.description ? (
                  <p className="text-[11.5px] text-muted leading-snug">
                    {pendingAgent.agent.description}
                  </p>
                ) : null}
                <div className="grid sm:grid-cols-2 gap-2">
                  {pendingAgent.agent.manifest.inputs.map((inp) => (
                    <Field
                      key={inp.name}
                      label={inp.label}
                      required={inp.required}
                    >
                      {(id) => {
                        const value = pendingAgent.values[inp.name] ?? "";
                        const setVal = (v: string) =>
                          setPendingAgent((p) =>
                            p
                              ? { ...p, values: { ...p.values, [inp.name]: v } }
                              : p,
                          );
                        if (inp.type === "textarea") {
                          return (
                            <Textarea
                              id={id}
                              rows={2}
                              value={value}
                              onChange={(e) => setVal(e.target.value)}
                              disabled={sending}
                            />
                          );
                        }
                        if (inp.type === "boolean") {
                          return (
                            <label className="inline-flex items-center gap-2 h-9 text-[13px] text-ink">
                              <input
                                id={id}
                                type="checkbox"
                                checked={value === "true"}
                                onChange={(e) =>
                                  setVal(e.target.checked ? "true" : "false")
                                }
                                disabled={sending}
                              />
                              {value === "true" ? "Yes" : "No"}
                            </label>
                          );
                        }
                        if (inp.type === "select") {
                          return (
                            <Select
                              id={id}
                              value={value}
                              onChange={(e) => setVal(e.target.value)}
                              disabled={sending}
                            >
                              {(inp.options ?? []).map((o) => (
                                <option key={o} value={o}>
                                  {o}
                                </option>
                              ))}
                            </Select>
                          );
                        }
                        return (
                          <Input
                            id={id}
                            type={inp.type === "number" ? "number" : "text"}
                            value={value}
                            onChange={(e) => setVal(e.target.value)}
                            disabled={sending}
                          />
                        );
                      }}
                    </Field>
                  ))}
                </div>
                <p className="text-[11px] text-faint">
                  Runs the published workflow here — steps, approvals, and the
                  result land in this conversation.
                </p>
              </div>
            ) : null}
            <PermissionPane key={activeId} sessionId={activeId} />
            {files.attachments.length > 0 || files.uploading > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                {files.attachments.map((file) => (
                  <span
                    key={file.id}
                    className="group inline-flex items-center gap-1.5 rounded-md border border-line bg-surface-2 py-1 pl-1 pr-1.5"
                  >
                    {file.previewUrl ? (
                      <img
                        src={file.previewUrl}
                        alt=""
                        className="size-7 rounded object-cover"
                      />
                    ) : (
                      <FileText className="size-4 ml-1 text-faint" />
                    )}
                    <span className="max-w-[14rem] truncate text-[12px] text-ink">
                      {file.name}
                    </span>
                    <IconButton
                      size="sm"
                      variant="ghost"
                      onClick={() => files.remove(file.id)}
                      aria-label={`Remove ${file.name}`}
                      className="hover:text-danger"
                    >
                      <X className="size-3" />
                    </IconButton>
                  </span>
                ))}
                {files.uploading > 0 ? (
                  <span className="text-[12px] text-muted">
                    Uploading {files.uploading}…
                  </span>
                ) : null}
              </div>
            ) : null}

            {files.error ? (
              <p className="text-[12px] text-danger">{files.error}</p>
            ) : null}

            {cardNotice ? (
              <p className="text-[12px] text-ok">{cardNotice}</p>
            ) : null}
            {cardError ? (
              <p className="text-[12px] text-danger">{cardError}</p>
            ) : null}

            {/* The card the sentence is asking for. It sits above the
                composer rather than replacing it: the text, the
                attachments and Enter all keep working. */}
            {draft ? (
              draft.intent === "schedule" ? (
                <ScheduleCard
                  title={draft.title}
                  cron={draft.cron}
                  label={draft.label}
                  committed={draft.committed}
                  onCronChange={(cron) => setCronEdit({ for: input, cron })}
                  onCreate={() => void createCard()}
                  onDismiss={() => setDismissed(input)}
                  creating={creating}
                />
              ) : (
                <TaskCard
                  title={draft.title}
                  onCreate={() => void createCard()}
                  onDismiss={() => setDismissed(input)}
                  creating={creating}
                  disabledReason={
                    activeProjectId ? null : "Pick a project first"
                  }
                />
              )
            ) : null}

            <div
              className={cn(
                "flex items-end gap-2 rounded-md transition-colors",
                dragging && "outline outline-2 outline-accent",
              )}
              onDragOver={(e) => {
                // Only claim the drop when it is actually files; dragging
                // selected text over the box must not look droppable.
                if (!e.dataTransfer.types.includes("Files")) return;
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                if (!e.dataTransfer.files.length) return;
                e.preventDefault();
                setDragging(false);
                void files.add(e.dataTransfer.files);
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) void files.add(e.target.files);
                  // Cleared so picking the same file twice still fires.
                  e.target.value = "";
                }}
              />
              <IconButton
                onClick={() => setAgentsOpen((o) => !o)}
                disabled={sending}
                aria-label="Run a workflow agent"
                title="Run a workflow agent"
                aria-pressed={agentsOpen || Boolean(pendingAgent)}
                className={cn(
                  "h-9 w-9 shrink-0",
                  pendingAgent && "bg-accent-soft text-accent",
                )}
              >
                <Bot className="size-4" />
              </IconButton>
              <IconButton
                onClick={() => fileInputRef.current?.click()}
                disabled={sending}
                aria-label="Attach a file"
                title="Attach a file or image"
                className="h-9 w-9 shrink-0"
              >
                <Paperclip className="size-4" />
              </IconButton>
              <Textarea
                rows={2}
                value={input}
                onChange={(e) => {
                  const value = e.target.value;
                  setCardNotice(null);
                  setCardError(null);
                  // A dismissal belongs to one sentence. While the text is
                  // still that sentence the card stays down; once it is
                  // something else, the card is allowed to come back.
                  setDismissed((current) => dismissalAfterEdit(current, value));
                  updateInput(value);
                }}
                onPaste={(e) => {
                  // A pasted screenshot is the single most common way an
                  // image gets attached, and it arrives as a clipboard file.
                  const pasted = Array.from(e.clipboardData.files);
                  if (pasted.length === 0) return;
                  e.preventDefault();
                  void files.add(pasted);
                }}
                onKeyDown={(e) => {
                  const action = keyAction(e.key, e.shiftKey, draft);
                  if (action === "none" || action === "newline") return;
                  e.preventDefault();
                  if (action === "revert") {
                    // Back to plain text: the sentence stays, the card goes.
                    // Only a card that is actually showing can be dismissed —
                    // otherwise Escape in an empty composer would remember an
                    // empty sentence and hide every card that followed.
                    if (draft) setDismissed(dismiss(input, true));
                    return;
                  }
                  if (action === "create") {
                    void createCard();
                    return;
                  }
                  submit();
                }}
                placeholder={
                  dragging
                    ? "Drop to attach…"
                    : "Describe the change you want, or paste a screenshot…"
                }
                disabled={sending}
                className="flex-1"
              />
              <Button
                variant="primary"
                onClick={submit}
                disabled={
                  sending ||
                  (pendingAgent
                    ? !pendingAgentValid
                    : !input.trim() && files.attachments.length === 0)
                }
                aria-label="Send"
                className="h-9"
              >
                {pendingAgent ? (
                  <Bot className="size-4" />
                ) : (
                  <Send className="size-4" />
                )}
                {sending ? "Working…" : pendingAgent ? "Run agent" : "Send"}
              </Button>
            </div>
            <div className="flex items-center gap-2">
              {routingPreview ? (
                <span
                  className="inline-flex items-center gap-1.5 text-[11px] text-faint min-w-0"
                  title={routingPreview.reasoning}
                >
                  <Wand2 className="size-3 text-accent shrink-0" />
                  Likely
                  <span className="text-muted truncate">
                    {HARNESS_LABELS[
                      routingPreview.harness as HarnessId
                    ]?.trim() || routingPreview.harness}
                  </span>
                  {routingPreview.category ? (
                    <span className="text-faint shrink-0">
                      · {routingPreview.category}
                    </span>
                  ) : null}
                </span>
              ) : null}
              <span className="eyebrow">Run with</span>
              <ModelPicker
                value={selection}
                onChange={setSelection}
                disabled={sending}
              />
              <span className="text-[11px] text-faint ml-auto">
                Enter sends · Shift+Enter for a new line
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Message({
  message,
  onRetry,
  onOpenTrace,
}: {
  message: ChatMessage;
  onRetry: () => void;
  onOpenTrace: (taskId: string) => void;
}) {
  const failed = message.status === "failed";

  if (message.role === "user") {
    return (
      <div className="flex flex-col items-end gap-1">
        {message.attachments?.length ? (
          /* What was sent, kept on the message so it survives a reload —
             the object URLs behind the composer's thumbnails do not. */
          <div className="flex flex-wrap justify-end gap-1.5 max-w-[85%]">
            {message.attachments.map((file) => (
              <a
                key={file.id}
                href={API.url(`/api/attachments/${file.id}`)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface-2 px-2 py-1 text-[12px] text-ink hover:border-line-strong"
                title={`${file.name} · ${formatBytes(file.size)}`}
              >
                {file.mimeType.startsWith("image/") ? (
                  <img
                    src={API.url(`/api/attachments/${file.id}`)}
                    alt=""
                    className="size-6 rounded object-cover"
                  />
                ) : (
                  <FileText className="size-3.5 text-faint" />
                )}
                <span className="max-w-[12rem] truncate">{file.name}</span>
              </a>
            ))}
          </div>
        ) : null}
        {message.content ? (
          <div className="max-w-[85%] px-3.5 py-2 rounded-lg bg-accent text-accent-fg text-[13px] whitespace-pre-wrap">
            {message.content}
          </div>
        ) : null}
      </div>
    );
  }

  if (message.kind === "workflow") {
    const wfStatus = message.workflowStatus ?? message.status ?? "running";
    const tone =
      message.status === "failed"
        ? "danger"
        : wfStatus === "success" || message.status === "completed"
          ? "ok"
          : "accent";
    return (
      <div className="flex flex-col gap-1.5 items-start w-full max-w-[85%]">
        <div className="flex items-center gap-2 flex-wrap">
          <Badge tone={tone}>
            <Workflow className="size-3 mr-1" />
            {message.workflowName ?? "Workflow agent"}
          </Badge>
          <span className="text-[11px] text-faint capitalize">
            {wfStatus.replace("_", " ")}
          </span>
          {message.workflowId && message.runId ? (
            <a
              href={`#/workflows/${message.workflowId}?run=${message.runId}`}
              className="inline-flex items-center gap-1 text-[11px] text-accent hover:underline"
            >
              <Waypoints className="size-3" />
              Open run
            </a>
          ) : null}
          {!message.status ? <StatusDot tone="accent" pulse /> : null}
        </div>
        <div
          className={cn(
            "w-full px-3.5 py-2.5 rounded-lg border text-[13px] break-words",
            failed
              ? "bg-danger-soft border-danger text-danger"
              : "bg-surface border-line text-ink",
          )}
        >
          <Markdown>{message.content || "(no output)"}</Markdown>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5 items-start">
      <div className="flex items-center gap-2">
        <Badge tone={failed ? "danger" : "neutral"}>
          {failed ? "Failed" : (message.harness ?? "assistant")}
        </Badge>
        {message.model ? (
          <span className="font-mono text-[10px] text-faint">
            {message.model}
          </span>
        ) : null}
        {failed ? (
          <IconButton size="sm" onClick={onRetry} aria-label="Try again">
            <RotateCcw className="size-3.5" />
          </IconButton>
        ) : null}
        {message.taskId ? (
          <button
            onClick={() => onOpenTrace(message.taskId!)}
            className="flex items-center gap-1 text-[11px] text-faint hover:text-accent transition-colors"
          >
            <Waypoints className="size-3" />
            View trace
          </button>
        ) : null}
      </div>
      <div
        className={cn(
          "max-w-[85%] px-3.5 py-2.5 rounded-lg border text-[13px] break-words",
          failed
            ? "bg-danger-soft border-danger text-danger"
            : "bg-surface border-line text-ink",
        )}
      >
        <Markdown>{message.content || "(no output)"}</Markdown>
      </div>
      {message.activity?.length ? (
        <ActivityTrail events={message.activity} />
      ) : null}
    </div>
  );
}

/** Terminal-ish output reads better monospaced. */

/** Byte counts on an attachment chip, at a glance rather than exactly. */
function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}
