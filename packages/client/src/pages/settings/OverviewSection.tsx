import { Button, Card } from "../../components/ui";
import {
  HARNESS_IDS,
  harnessConfigOr,
  type SettingsConfig,
  type SettingsSectionId,
} from "./types";

/**
 * Settings overview — the first screen, in plain language.
 *
 * Every deep section still exists below, but the overview answers "what is
 * Hive set up to do right now" in six cards, each showing its *current*
 * values read from the draft, with one obvious button into the section
 * that changes it. Nothing here edits directly: one save flow, one place
 * per setting.
 */
export function OverviewSection({
  draft,
  onJump,
}: {
  draft: SettingsConfig;
  onJump: (id: SettingsSectionId) => void;
}) {
  const enabledAgents = HARNESS_IDS.filter(
    (id) => harnessConfigOr(draft.harnesses, id).enabled,
  ).length;
  const llm = draft.routing.llm ?? {
    enabled: true,
    model: "",
    selectModel: true,
    timeoutMs: 20000,
    minConfidence: 0.5,
    cacheTtlMs: 300000,
  };
  const pipeline = draft.loop.pipeline;
  const routingModel = llm.model || draft.routing.llmModel || "";

  const cards: Array<{
    title: string;
    summary: string;
    detail: string;
    jump: SettingsSectionId;
    jumpLabel: string;
  }> = [
    {
      title: "Your agents",
      summary: `${enabledAgents} of ${HARNESS_IDS.length} agent CLIs switched on`,
      detail:
        "The CLIs bring their own sign-in. Hive only decides which ones it may drive.",
      jump: "harnesses",
      jumpLabel: "Manage agents",
    },
    {
      title: "Models they can run",
      summary: "Discovered live from each CLI and your local model servers",
      detail:
        "Nothing to type here — Hive asks every agent what it can run. This screen just browses that catalogue.",
      jump: "models",
      jumpLabel: "Browse models",
    },
    {
      title: "Who does which work",
      summary: llm.enabled
        ? `A small model picks the agent${routingModel ? ` (${routingModel})` : " automatically"}`
        : "Fixed rules pick the agent (no model call)",
      detail: `Fallback when nothing matches: ${draft.routing.default || "first available agent"}. Your soul.md pins always win.`,
      jump: "routing",
      jumpLabel: "Change routing",
    },
    {
      title: "Safety gate",
      summary: draft.permission.enabled
        ? `On — Hive stops and asks before destructive commands (waits ${Math.round(draft.permission.timeout / 1000)}s)`
        : "Off — agents run commands without asking",
      detail:
        "Approving a stopped command re-runs the task with that exact command allowed.",
      jump: "permissions",
      jumpLabel: "Change safety",
    },
    {
      title: "Limits & staged loop",
      summary: `${draft.loop.maxIterations} attempts · ${Math.round(draft.loop.timeoutMs / 60000)} min per task · ${
        draft.loop.maxConcurrentAgents || "auto"
      } agents at once`,
      detail: pipeline?.enabled
        ? `Staged loop on (plan → implement → test → independent review → ship). Approval mode: ${pipeline.approvalMode ?? "manual"}.`
        : "Staged loop off — single-agent runs. Turn it on for gated, reviewed tasks.",
      jump: "execution",
      jumpLabel: "Change limits",
    },
    {
      title: "Memory (Second Brain)",
      summary: draft.secondBrain.enabled
        ? "On — Hive learns which agents finish which work"
        : "Off — nothing is remembered between tasks",
      detail:
        "Stores live in soul.md and per-category notes you can read and edit under Memory.",
      jump: "second-brain",
      jumpLabel: "Change memory",
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <p className="text-[13px] text-muted max-w-[68ch]">
        Six things decide how Hive behaves. This screen shows how each one is
        set right now — open a card to change it. Everything most people need is
        in the first five; the deep knobs live in their sections.
      </p>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {cards.map((card) => (
          <Card key={card.title} className="p-4 flex flex-col gap-2">
            <h3 className="text-[14px] font-semibold text-ink">{card.title}</h3>
            <p className="text-[13px] text-ink">{card.summary}</p>
            <p className="text-[12px] text-muted flex-1">{card.detail}</p>
            <div>
              <Button onClick={() => onJump(card.jump)}>
                {card.jumpLabel} →
              </Button>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
