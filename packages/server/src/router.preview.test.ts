import { describe, it, expect, vi } from "vitest";
import { Router } from "./router";
import { createDefaultConfig, type Config } from "./config";
import type { Harness } from "@hive/shared/harness";
import type { LayaPredictor } from "./laya";

/**
 * The preview path, tested without ever spawning a CLI.
 *
 * The composer asks for a routing preview on every pause in typing, so the
 * one thing this path must never do is call a model. The test below wires up
 * a router whose *real* route does reach both model layers — the classifier
 * and the LLM — and then shows that the preview does not.
 */

const AVAILABLE = ["opencode", "claude-code"];

/** A harness that fails loudly if anything routes through it. */
function failingHarness(name: string) {
  const execute = vi.fn(async () => {
    throw new Error("the preview must not reach a model");
  });
  const harness: Harness = {
    name,
    isAvailable: async () => true,
    execute,
    isCompatible: () => true,
  };
  return { harness, execute };
}

/** A classifier that abstains, so the LLM layer gets its turn. */
const abstainingClassifier: LayaPredictor = {
  predict: vi.fn(async () => ({
    category: "test",
    categoryConfidence: 0.1,
    complexity: 1,
    needsStrongModel: 1,
    multiFile: 0,
    risk: 0,
    destructive: 0,
  })),
};

/** A config with both model layers switched on and reachable. */
function configWithModelLayers(): Config {
  const config = createDefaultConfig();
  config.routing.llm.model = "claude-code/anthropic/haiku";
  config.routing.llm.minConfidence = 0.5;
  // The tests assert on single decisions, so a cache would mask them.
  config.routing.llm.cacheTtlMs = 0;
  config.harnesses.opencode.enabled = true;
  config.harnesses["claude-code"].enabled = true;
  return config;
}

describe("Router — preview", () => {
  it("decides from the keyword rules", () => {
    const router = new Router(createDefaultConfig(), new Map());
    const result = router.preview("write unit tests for the router", {
      availableHarnesses: AVAILABLE,
    });
    expect(result.harness).toBe("opencode");
    expect(result.strategy).toBe("rule");
    expect(result.category).toBe("test");
    expect(result.reasoning).toContain("Test-related");
  });

  it("falls back to the semantic layer when no rule matches", () => {
    const router = new Router(createDefaultConfig(), new Map());
    const result = router.preview("please write some vitest assertions", {
      availableHarnesses: AVAILABLE,
    });
    expect(result.harness).toBe("opencode");
    expect(["semantic", "rule"]).toContain(result.strategy);
  });

  it("uses the fallback when no harnesses are available", () => {
    const config = createDefaultConfig();
    const router = new Router(config, new Map());
    const result = router.preview("anything", { availableHarnesses: [] });
    expect(result.harness).toBe(config.routing.fallback);
    expect(result.reasoning).toContain("No harnesses available");
  });

  it("never reaches the model layers, even when they are switched on", async () => {
    const { harness, execute } = failingHarness("claude-code");
    const config = configWithModelLayers();
    const router = new Router(
      config,
      new Map<string, Harness>([
        ["opencode", failingHarness("opencode").harness],
        ["claude-code", harness],
      ]),
      abstainingClassifier,
    );

    // The real route does reach a model — that is what makes the assertion
    // below mean something rather than passing because nothing was wired up.
    await router.route("write unit tests for the router");
    expect(execute).toHaveBeenCalled();
    execute.mockClear();
    (abstainingClassifier.predict as ReturnType<typeof vi.fn>).mockClear();

    const preview = router.preview("write unit tests for the router");

    expect(execute).not.toHaveBeenCalled();
    expect(abstainingClassifier.predict).not.toHaveBeenCalled();
    expect(preview.harness).toBe("opencode");
    expect(preview.strategy).toBe("rule");
  });
});
