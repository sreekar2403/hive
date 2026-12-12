import { LoopState } from "@hive/shared";
import { Harness, HarnessEvent } from "@hive/shared/harness";
import type { HarnessAttachment } from "@hive/shared/harness";
import { Config, harnessEnabled } from "./config";
import { Router, type RoutingResult } from "./router";
import type { SoulRoutingGuidance } from "./secondBrain/starterSoul";
import type { RoutingHint } from "./secondBrain/types";
import { endSpan, log, recordSpan, startSpan } from "./telemetry";

export type LoopCallback = (
  iteration: number,
  output: string,
  success: boolean,
  filesChanged?: string[],
) => Promise<void>;

/**
 * Ceilings on what a retry carries forward. Windows caps a command line at
 * roughly 32k and the prompt is one argument of it, so this is a real limit
 * rather than a stylistic one.
 */
const MAX_RETRY_PROMPT_CHARS = 12000;
const MAX_RETRY_ERROR_CHARS = 4000;

/** Keeps the head — that is the instruction; the tail is what repeats. */
function clamp(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}
[…truncated]`;
}

export class LoopEngine {
  private state: LoopState;
  private config: Config;
  private harnesses: Map<string, Harness>;
  private router: Router;
  /**
   * Second Brain context for the current run, prepended to the prompt the
   * harness receives but deliberately kept *out* of `state.currentPrompt`.
   *
   * That separation is load-bearing. Routing and the retry prompt are both
   * derived from `currentPrompt`; if the briefing lived there, a lesson that
   * happened to mention "tests" would re-route the task, and each retry would
   * stack another copy of the briefing onto the prompt.
   */
  private preamble = "";
  /** Learned routing advice for this run, passed through to the Router. */
  private hints: RoutingHint[] = [];
  /** The user's stated routing preferences from soul.md, for this run. */
  private soul: SoulRoutingGuidance | undefined;
  /** Conversation history for context, prepended to the initial prompt. */
  private conversationHistory: Array<{ role: string; content: string }> = [];
  /**
   * Resume candidate for this run: the native session the same chat last
   * used, with the harness it ran on. Only honoured when the iteration
   * actually runs on that harness *and* the adapter supports resuming —
   * see resumeSessionIdFor. A harness switch (or an adapter without a
   * resume mechanism) silently runs fresh instead.
   */
  private pendingResume: { harness: string; sessionId: string } | null = null;
  /**
   * Harnesses that answered this run with silence, and are therefore out of
   * the running for the rest of it.
   *
   * Per-run, not global: a CLI that is stuck now because a local model never
   * loaded is fine again once it has, and a permanent blacklist would slowly
   * starve the router of choices over a long-lived server.
   */
  private silentHarnesses = new Set<string>();

  constructor(
    config: Config,
    harnesses: Map<string, Harness>,
    router?: Router,
  ) {
    this.config = config;
    this.harnesses = harnesses;
    this.router = router || new Router(config, harnesses);
    this.state = {
      iteration: 0,
      maxIterations: config.loop.maxIterations,
      currentPrompt: "",
      previousOutput: null,
      success: false,
      error: null,
      sessionId: null,
      sessionHarness: null,
      currentHarness: null,
    };
  }

  start(
    initialPrompt: string,
    conversationHistory?: Array<{ role: string; content: string }>,
  ): LoopState {
    this.conversationHistory = conversationHistory ?? [];
    this.silentHarnesses.clear();
    this.state = {
      ...this.state,
      currentPrompt: initialPrompt,
      iteration: 0,
      success: false,
      error: null,
      previousOutput: null,
      sessionId: null,
      sessionHarness: null,
      currentHarness: null,
    };
    return this.state;
  }

  /**
   * `taskId` and `parentSpan` are optional so the engine stays usable (and
   * unit-testable) without a telemetry context; when they're supplied each
   * iteration and harness spawn is recorded as a span.
   *
   * `options.cwd` is the working tree the harness should run in — without
   * it every task runs against whichever directory the server was started
   * from, so a project's files never change. `options.harness` pins the
   * harness for the whole run rather than re-routing on each retry.
   */
  async run(
    onIteration: LoopCallback,
    taskId?: string,
    parentSpan?: string,
    projectId?: string | null,
    options?: {
      cwd?: string;
      harness?: string;
      /** Model in the CLI's own notation; see models/catalog.ts. */
      model?: string;
      agent?: string;
      /** Forwarded live, so the UI can show work as it happens. */
      onEvent?: (event: HarnessEvent) => void;
      /** Second Brain briefing, prepended to every iteration's prompt. */
      preamble?: string;
      /** Learned routing advice; advisory, see Router.applyHints. */
      hints?: RoutingHint[];
      /**
       * soul.md's routing section. Passed on every iteration because the
       * engine re-routes on retry, and a run that ignored the user's stated
       * preference on attempt two would be worse than one that never read it.
       */
      soul?: SoulRoutingGuidance;
      /** Conversation history for context. */
      conversationHistory?: Array<{ role: string; content: string }>;
      /**
       * Resume candidate: the native session this chat last used, with the
       * harness it ran on. Honoured per iteration by resumeSessionIdFor —
       * a re-route to another harness (e.g. the silence fallback) drops
       * it automatically, since it names the harness it belongs to.
       */
      resume?: { harness: string; sessionId: string } | null;
      /** Files the person attached, forwarded to the CLI as it prefers. */
      attachments?: HarnessAttachment[];
      /**
       * Cancels the run. Forwarded to the harness so the child process is
       * killed, and checked between iterations so a cancelled run never
       * starts another one. The runtime permission guard uses this to stop
       * an agent that reached for a destructive command.
       */
      signal?: AbortSignal;
    },
  ): Promise<LoopState> {
    const traced = Boolean(taskId);
    this.preamble = options?.preamble ?? "";
    this.hints = options?.hints ?? [];
    this.soul = options?.soul;
    this.pendingResume = options?.resume ?? null;

    this.start(this.state.currentPrompt, options?.conversationHistory);

    // A pin is a contract, not a preference. The caller named this harness
    // on purpose (the Chat composer's picker, or a fan-out child's assigned
    // piece), so the silence branch below fails the task rather than handing
    // the work to another provider behind their back. It used to drop the
    // pin and re-route, which replaced a silent local run with
    // claude-sonnet-4 and someone else's expired OAuth.
    let pinnedHarness = options?.harness;
    let pinnedModel = options?.model;

    while (this.state.iteration < this.state.maxIterations) {
      if (options?.signal?.aborted) break;
      this.state.iteration++;

      // Route before building: whether the history block is needed
      // depends on which harness this iteration lands on — a resumed
      // native session already holds the conversation, a fresh run does
      // not. (Routing has no prompt dependency, so the order is free.)
      const decision = await this.route(pinnedHarness);
      const harness = this.harnesses.get(decision.harness);

      // Build prompt with context
      const prompt = this.buildPrompt(
        this.resumeSessionIdFor(decision.harness) !== undefined,
      );

      const iterationSpan =
        traced && taskId
          ? startSpan(
              taskId,
              `Iteration ${this.state.iteration}`,
              "iteration",
              parentSpan ?? null,
              { harness: decision.harness },
            )
          : null;

      if (!harness) {
        this.state.error = `Harness '${decision.harness}' not available`;
        if (taskId) {
          log("error", "loop", this.state.error, { taskId, projectId });
        }
        if (iterationSpan) endSpan(iterationSpan, "failed");
        break;
      }

      // Execute
      const spawnStart = Date.now();
      // A model pinned by the caller (the Chat composer's picker) wins; the
      // router's choice is used when there is none. Without this second half
      // the router could choose a model across providers and then never get
      // to run it — every task would fall back to the harness default.
      const result = await harness.execute(prompt, {
        cwd: options?.cwd ?? process.cwd(),
        model: pinnedModel || decision.model,
        agent: options?.agent || decision.agent,
        onEvent: options?.onEvent,
        signal: options?.signal,
        attachments: options?.attachments,
        resumeSessionId: this.resumeSessionIdFor(decision.harness),
        // `loop.timeoutMs` was config nobody passed on, so a CLI that
        // stopped making progress ran until a person noticed. Per
        // iteration, not per task: each attempt gets the full budget,
        // which is what "how long may one harness run take" means.
        timeout: this.config.loop.timeoutMs,
        // How long this CLI may say nothing before we stop waiting on it
        // and take the work elsewhere. See the silence branch below.
        idleTimeout: this.config.loop.idleTimeoutMs,
      });
      // Remember where this run lived so the chat's next turn can resume
      // it. Only a run that named its session counts — a later iteration
      // that reports nothing must not clobber an earlier capture with a
      // blank, nor attribute it to a harness that never produced it.
      // Record who actually ran this iteration even when it reports no
      // native session id — callers (e.g. the staged pipeline's independent
      // judge) need the acting harness, not just the resumable-session one.
      // Deliberately separate from the sessionId/sessionHarness pairing
      // below, which a later no-session iteration must not clobber.
      this.state.currentHarness = decision.harness;
      if (result.sessionId) {
        this.state.sessionId = result.sessionId;
        this.state.sessionHarness = decision.harness;
      }
      // Aggregate usage across iterations for budget tracking.
      if (result.usage) {
        const u = this.state.usage ?? { totalTokens: 0, costUsd: 0 };
        u.totalTokens = (u.totalTokens ?? 0) + (result.usage.totalTokens ?? 0);
        u.costUsd = (u.costUsd ?? 0) + (result.usage.costUsd ?? 0);
        if (result.usage.inputTokens)
          u.inputTokens = (u.inputTokens ?? 0) + result.usage.inputTokens;
        if (result.usage.outputTokens)
          u.outputTokens = (u.outputTokens ?? 0) + result.usage.outputTokens;
        this.state.usage = u;
      }
      if (traced && taskId) {
        recordSpan(
          taskId,
          `${decision.harness} run`,
          "harness",
          iterationSpan,
          spawnStart,
          result.success ? "ok" : "failed",
          {
            exitCode: result.exitCode,
            durationMs: result.duration,
            filesChanged: result.filesChanged,
            stderr: result.stderr ? result.stderr.slice(0, 600) : undefined,
          },
        );
        for (const toolCall of (result.events ?? []).filter(
          (e) => e.type === "tool",
        )) {
          recordSpan(
            taskId,
            toolCall.tool ?? "tool",
            "tool",
            iterationSpan,
            toolCall.at,
            "ok",
            { detail: toolCall.detail },
          );
        }
        if (result.filesChanged?.length) {
          recordSpan(
            taskId,
            `${result.filesChanged.length} file(s) changed`,
            "git",
            iterationSpan,
            spawnStart,
            "ok",
            { files: result.filesChanged.slice(0, 50) },
          );
        }
        log(
          result.success ? "info" : "warn",
          decision.harness,
          result.success
            ? `Finished in ${result.duration}ms`
            : `Exited with code ${result.exitCode}`,
          {
            taskId,
            projectId,
            context: { stderr: result.stderr?.slice(0, 400) },
          },
        );
      }

      // Notify callback
      await onIteration(
        this.state.iteration,
        result.output,
        result.success,
        result.filesChanged,
      );

      // ---- Silence: try a different provider ---------------------------
      //
      // The harness ran and told us nothing — no event, no text, no error.
      // That is not a failed attempt at the task, it is a CLI that never
      // attempted it, so none of the machinery below applies: there is no
      // error to feed into a retry prompt, and re-running the same binary
      // with a better-worded request cannot help. What can help is the
      // other three CLIs sitting installed and idle.
      //
      // The prompt is deliberately left exactly as it was. The next harness
      // gets the original request, not a request with a note about somebody
      // else's failure attached to it.
      //
      // A successful run is never rerouted, however quiet it was. `silent`
      // is a diagnosis of a failure, not a verdict on one that worked.
      if (
        result.silent &&
        !result.success &&
        !result.aborted &&
        this.config.loop.harnessFallback !== false
      ) {
        this.silentHarnesses.add(decision.harness);
        const alternatives = this.routableHarnesses();
        // A caller pin stops the fallback outright: switching providers
        // behind an explicit choice is worse than failing the task. The
        // message names the harness that went quiet so the next step is
        // obvious (restart its CLI, pick its model, or unpin).
        const pinned = Boolean(options?.harness);

        if (iterationSpan) {
          endSpan(iterationSpan, "failed", {
            silent: true,
            pinned,
            switched: !pinned && alternatives.length > 0,
          });
        }

        if (pinned) {
          this.state.error =
            result.stderr ||
            `${decision.harness} produced no output — this task was pinned to ${decision.harness}, so it was not handed to another harness`;
          if (taskId) {
            log(
              "error",
              "loop",
              `Pinned to ${decision.harness} and it went silent — not switching harnesses`,
              {
                taskId,
                projectId,
                context: { model: pinnedModel || decision.model },
              },
            );
          }
          break;
        }

        if (alternatives.length > 0) {
          if (taskId) {
            log(
              "warn",
              "loop",
              `${decision.harness} produced no output — handing the task to ${alternatives.join(" or ")}`,
              {
                taskId,
                projectId,
                context: { model: pinnedModel || decision.model },
              },
            );
          }
          // Both pins go: see where they are declared.
          pinnedHarness = undefined;
          pinnedModel = undefined;
          // Not previousOutput — there was no output. Recording the silence
          // as a previous attempt would paste "" into the next prompt.
          this.state.error =
            result.stderr || `${decision.harness} never responded`;
          if (this.state.iteration >= this.state.maxIterations) break;
          continue;
        }

        // Nothing left to fall back to. Stop and say so plainly, rather
        // than spending the remaining iterations on harnesses already
        // known to be silent.
        this.state.error =
          result.stderr ||
          "Every available harness stopped responding without producing output";
        if (taskId) {
          log("error", "loop", "No harness left to fall back to", {
            taskId,
            projectId,
          });
        }
        break;
      }

      // A run that ran out of time is a failure, and a retryable one: the
      // next attempt may be the one that finishes. It must not fall into
      // the cancellation branch below, which stops the loop outright.
      if (result.timedOut) {
        this.state.previousOutput = result.output;
        this.state.error = result.stderr || "The harness ran out of time";
        if (iterationSpan) endSpan(iterationSpan, "failed", { timedOut: true });
        if (this.state.iteration >= this.state.maxIterations) break;
        this.state.currentPrompt = this.buildRetryPrompt(result);
        continue;
      }

      // A cancelled run is not a failure to retry — somebody stopped it on
      // purpose. Report why and leave the loop.
      if (result.aborted) {
        this.state.previousOutput = result.output;
        this.state.error = "Run cancelled";
        if (iterationSpan) endSpan(iterationSpan, "failed", { aborted: true });
        break;
      }

      // Check if we're done
      if (result.success) {
        this.state.success = true;
        this.state.currentPrompt = "";
        if (iterationSpan) endSpan(iterationSpan, "ok");
        break;
      }

      // Update state for next iteration
      this.state.previousOutput = result.output;
      this.state.error = result.stderr || "Execution failed";

      // Check retry threshold
      const willRetry = this.shouldRetry(result);
      if (iterationSpan) {
        endSpan(iterationSpan, "failed", { willRetry });
      }
      if (willRetry) {
        this.state.currentPrompt = this.buildRetryPrompt(result);
      } else {
        // Need human intervention
        if (taskId) {
          log("warn", "loop", "Stopping: the error isn't one we retry on", {
            taskId,
          });
        }
        break;
      }
    }

    return this.state;
  }

  private buildPrompt(resuming = false): string {
    const parts: string[] = [];
    if (this.preamble) parts.push(this.preamble);

    // Include conversation history for context (only on first iteration,
    // and never when natively resuming — the resumed session already
    // holds the conversation, so the block would be pure token spend).
    // Fences use "===": with no preamble this block leads the prompt, and
    // the prompt is a positional CLI argument — a leading "---" would be
    // parsed as an unknown option, killing the run before it starts.
    if (
      !resuming &&
      this.state.iteration === 1 &&
      this.conversationHistory.length > 0
    ) {
      parts.push("=== Conversation history ===");
      for (const msg of this.conversationHistory.slice(-8)) {
        parts.push(`${msg.role}: ${msg.content}`);
      }
      parts.push("=== End conversation history ===");
    }

    parts.push(this.state.currentPrompt);

    if (this.state.previousOutput) {
      parts.push("\n--- Previous attempt output ---");
      parts.push(this.state.previousOutput);
    }

    if (this.state.iteration > 1) {
      parts.push(
        `\n(Iteration ${this.state.iteration} of ${this.state.maxIterations})`,
      );
    }

    return parts.join("\n");
  }

  /**
   * Harnesses still worth routing to: registered, enabled, and not already
   * known to be silent this run.
   */
  private routableHarnesses(): string[] {
    return this.router
      .availableHarnesses()
      .filter((name) => !this.silentHarnesses.has(name));
  }

  /**
   * The native session id to hand this iteration's harness, if resuming.
   *
   * Three conditions, all required: there is a candidate from the chat's
   * previous turn, this iteration is actually running on the harness that
   * candidate belongs to, and that harness declares a verified resume
   * mechanism. Anything else — a harness switch, a re-route after a
   * silent harness, an adapter without one — runs fresh and returns
   * undefined, which adapters treat as "no resume requested".
   */
  private resumeSessionIdFor(harnessName: string): string | undefined {
    const resume = this.pendingResume;
    if (!resume || resume.harness !== harnessName) return undefined;
    if (!this.harnesses.get(harnessName)?.supportsResume?.()) return undefined;
    return resume.sessionId;
  }

  private async route(pinned?: string): Promise<RoutingResult> {
    if (
      pinned &&
      this.harnesses.has(pinned) &&
      // Defence in depth: a pin must not resurrect a harness the user
      // turned off in Settings. The orchestrator refuses disabled pins
      // before we get here; this keeps the guarantee even if another
      // caller (headless `hive run`, a future entry point) does not.
      harnessEnabled(this.config, pinned) &&
      !this.silentHarnesses.has(pinned)
    ) {
      return {
        harness: pinned,
        model: "",
        reasoning: "Harness pinned for this run",
      };
    }

    // The router is asked over the surviving set rather than over all of
    // them, because it picks by fit and a silent harness can still be the
    // best fit on paper. Given the full list it would hand back the one we
    // just took the work away from, every iteration.
    const routable = this.routableHarnesses();
    return this.router.route(this.state.currentPrompt, {
      hints: this.hints,
      soul: this.soul,
      ...(this.silentHarnesses.size > 0
        ? { availableHarnesses: routable }
        : {}),
    });
  }

  /** Retry only on errors that look transient.
   *
   *  This used to bail out when `permission.enabled` was false, which tied
   *  retry-on-transient-error to an unrelated feature: turning off the
   *  approval gate silently disabled retries for timeouts and refused
   *  connections too. The two have nothing to do with each other. */
  private shouldRetry(result: { success: boolean; stderr: string }): boolean {
    if (result.success) return true;

    const retryableErrors = [
      "syntax error",
      "permission denied",
      "not found",
      "timeout",
      "connection refused",
    ];

    return retryableErrors.some((err) =>
      result.stderr.toLowerCase().includes(err),
    );
  }

  /**
   * The next attempt's prompt: the original, plus why the last one failed.
   *
   * Both halves are bounded, and that is not tidiness. Each retry appends
   * the previous error to a prompt that already contains the one before
   * it, so an error that quotes the prompt back — `File not found: <the
   * entire prompt>` is a real one — doubles the prompt every attempt. By
   * the sixth the run died with a spawn ENAMETOOLONG naming nothing
   * useful, because Windows caps a command line at ~32k and the prompt is
   * passed as a single argument.
   */
  private buildRetryPrompt(result: { stderr: string; output: string }): string {
    const error = clamp(
      result.stderr || result.output || "Unknown error",
      MAX_RETRY_ERROR_CHARS,
    );
    const base = clamp(this.state.currentPrompt, MAX_RETRY_PROMPT_CHARS);
    return `${base}\n\nThe previous attempt failed with the following error:\n\`\`\`\n${error}\n\`\`\`\n\nPlease try a different approach.`;
  }

  getState(): LoopState {
    return { ...this.state };
  }

  cancel(): void {
    this.state.currentPrompt = "";
    this.state.success = false;
  }
}
