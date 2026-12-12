import {
  Harness,
  HarnessExecutionResult,
  HarnessOptions,
} from "@hive/shared/harness";
import { OpenCodeParser } from "./eventStream";
import { probeAvailable, runHarness } from "./runner";
import { opencodeFileArgs } from "./attachments";

export class OpenCodeHarness implements Harness {
  name = "opencode";
  private _path: string;
  private _model: string;

  constructor(path = "opencode", model = "") {
    this._path = path;
    this._model = model;
  }

  isAvailable(): Promise<boolean> {
    return probeAvailable(this._path);
  }

  execute(
    prompt: string,
    options?: HarnessOptions,
  ): Promise<HarnessExecutionResult> {
    // `--format json` is the event stream (see OpenCodeParser); `--thinking`
    // makes reasoning blocks part of it instead of being dropped.
    //
    // `--auto` is not optional here, despite how its help text reads.
    // opencode asks for approval on some tool calls, and it asks on its own
    // stdin — which runner.ts closes, because these CLIs otherwise sit
    // waiting on a prompt nobody will answer. Without `--auto` the run does
    // not fail, it hangs: the log shows `message=asking permission=bash` and
    // then nothing, forever, until the task times out with no output.
    //
    // The approval itself is not being skipped, it is being moved. Hive
    // watches the tool-call stream and stops the agent on a destructive
    // command itself (permissions.ts + runtimeGuard.ts), and asks a human
    // through the UI, where there is somebody who can actually answer.
    // opencode v2 removed both `--pure` and `--dir` (verified against
    // `opencode run --help` on v2.5.1: unknown flags are a hard error, which
    // `hive doctor --deep` exists to catch). The workspace is now resolved
    // from the spawn directory, which runner.ts sets from `options.cwd`;
    // the v2 `--worktree` flag is deliberately unused because Hive owns
    // worktree lifecycle itself (branches.ts).
    const args = ["run", "--auto", "--format", "json", "--thinking"];

    const model = options?.model || this._model;
    if (model) {
      // opencode v2 addresses models as `provider/model` only; a bare name
      // (the old seeded default was "claude-sonnet-4") is a hard CLI error:
      // "Invalid model reference". Routing/catalogue ids always contain the
      // slash, so a bare value can only be a stale default or a guess —
      // drop it and let opencode use its own configured default instead of
      // failing the whole run.
      if (model.includes("/")) {
        args.push("--model", model);
      } else {
        console.warn(
          `[harness] opencode: ignoring invalid model reference "${model}" (expected provider/model); using opencode's configured default.`,
        );
      }
    }
    if (options?.agent) args.push("--agent", options.agent);

    // Resume the chat's native session when asked (`-s` is the short
    // form; the long form reads better next to the other flags). Placed
    // before the positional prompt like every other flag.
    if (options?.resumeSessionId) {
      args.push("--session", options.resumeSessionId);
    }

    // The prompt goes first, and the order is not cosmetic: `--file` is
    // declared variadic (`[array]`), so yargs keeps consuming positionals
    // after it. With the flag first, the prompt is swallowed as a second
    // filename and the run dies with
    //   Error: File not found: <the entire prompt>
    // which then feeds the retry loop a prompt containing its own error,
    // growing it each attempt until spawn fails with ENAMETOOLONG.
    args.push(prompt);

    // opencode takes any file type here, so nothing needs describing in
    // the prompt for it to be seen.
    args.push(...opencodeFileArgs(options?.attachments));

    return runHarness({
      command: this._path,
      args,
      options,
      parser: new OpenCodeParser(),
    });
  }

  supportsResume(): boolean {
    return true;
  }

  isCompatible(model: string): boolean {
    // opencode addresses every provider it knows as `provider/model`, so
    // anything in that form is fair game.
    return !model || model.includes("/") || model === this._model;
  }
}
