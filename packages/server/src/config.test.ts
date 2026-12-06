import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import {
  loadConfig,
  resetConfigCache,
  wasConfigLoadedFresh,
  harnessEnabled,
  createDefaultConfig,
} from "./config";

/**
 * `wasConfigLoadedFresh` is the seam that stops startup from re-enabling
 * every installed harness on every boot: bootstrap is for a config file
 * that does not exist yet, never for one the user has already written.
 */
describe("config load freshness", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hive-config-"));
    resetConfigCache();
  });

  afterEach(() => {
    resetConfigCache();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("reports a fresh load when no config file exists", () => {
    loadConfig(path.join(dir, "hive.config.json"));

    expect(wasConfigLoadedFresh()).toBe(true);
  });

  it("reports an existing config file as not fresh", () => {
    const file = path.join(dir, "hive.config.json");
    fs.writeFileSync(file, JSON.stringify({ loop: { maxIterations: 7 } }));

    const config = loadConfig(file);

    expect(wasConfigLoadedFresh()).toBe(false);
    expect(config.loop.maxIterations).toBe(7);
  });

  it("resets to not-fresh with the cache", () => {
    loadConfig(path.join(dir, "hive.config.json"));
    expect(wasConfigLoadedFresh()).toBe(true);

    resetConfigCache();
    expect(wasConfigLoadedFresh()).toBe(false);
  });
});

describe("loadConfig layering", () => {
  let dir: string;
  const envKeys = ["PORT", "HIVE_HOST", "HIVE_AUTH_TOKEN"] as const;
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hive-config-"));
    resetConfigCache();
    for (const k of envKeys) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    resetConfigCache();
    for (const k of envKeys) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("returns the cached object on every call, not a fresh copy", () => {
    const file = path.join(dir, "hive.config.json");
    const first = loadConfig(file);
    const second = loadConfig(file);

    // Anything that held the object (Router, LoopEngine) must see later
    // in-place edits, so identity is the contract.
    expect(second).toBe(first);
  });

  it("applies the PORT override when it parses as a number", () => {
    process.env.PORT = "4321";
    const config = loadConfig(path.join(dir, "hive.config.json"));
    expect(config.server.port).toBe(4321);
  });

  it("ignores a PORT that is not a number", () => {
    process.env.PORT = "not-a-port";
    const config = loadConfig(path.join(dir, "hive.config.json"));
    expect(config.server.port).toBe(3001); // built-in default
  });

  it("applies HIVE_HOST and HIVE_AUTH_TOKEN when set", () => {
    process.env.HIVE_HOST = "0.0.0.0";
    process.env.HIVE_AUTH_TOKEN = "secret";

    const config = loadConfig(path.join(dir, "hive.config.json"));
    expect(config.server.host).toBe("0.0.0.0");
    expect(config.server.authToken).toBe("secret");
  });

  it("falls back to defaults when the config file is malformed", () => {
    const file = path.join(dir, "hive.config.json");
    fs.writeFileSync(file, "{ this is not json");

    const config = loadConfig(file);

    // A broken file must not take the server down, and must not count as
    // "fresh" either — the user has written a file, even a broken one.
    expect(config.loop.maxIterations).toBe(
      createDefaultConfig().loop.maxIterations,
    );
    expect(wasConfigLoadedFresh()).toBe(false);
  });

  it("deep-merges nested overrides instead of replacing the whole block", () => {
    const file = path.join(dir, "hive.config.json");
    fs.writeFileSync(
      file,
      JSON.stringify({ loop: { maxIterations: 3 }, server: { port: 4444 } }),
    );

    const config = loadConfig(file);
    expect(config.loop.maxIterations).toBe(3);
    expect(config.server.port).toBe(4444);
    // Sibling defaults inside the touched blocks survive the merge.
    expect(config.loop.maxConcurrentAgents).toBe(
      createDefaultConfig().loop.maxConcurrentAgents,
    );
  });

  it("strips the legacy providers block and per-rule provider pins", () => {
    const file = path.join(dir, "hive.config.json");
    fs.writeFileSync(
      file,
      JSON.stringify({
        providers: { openai: { apiKey: "stale" } },
        routing: {
          rules: [
            { pattern: "fix", harness: "claude-code", provider: "openai" },
          ],
        },
      }),
    );

    const config = loadConfig(file) as unknown as {
      providers?: unknown;
      routing: { rules: Array<{ provider?: string; harness?: string }> };
    };

    expect(config.providers).toBeUndefined();
    expect(config.routing.rules[0].provider).toBeUndefined();
    // The rest of the rule survives the migration.
    expect(config.routing.rules[0].harness).toBe("claude-code");
  });
});

describe("harnessEnabled", () => {
  it("treats an explicit enabled: false as off", () => {
    const config = createDefaultConfig();
    config.harnesses["claude-code"].enabled = false;

    expect(harnessEnabled(config, "claude-code")).toBe(false);
  });

  it("treats enabled: true as on", () => {
    const config = createDefaultConfig();
    config.harnesses["claude-code"].enabled = true;

    expect(harnessEnabled(config, "claude-code")).toBe(true);
  });

  it("treats a harness with no config block as on", () => {
    // The local-model direct harnesses are not in HARNESS_IDS and have no
    // switch to have been turned off.
    const config = createDefaultConfig();

    expect(harnessEnabled(config, "lmstudio-direct")).toBe(true);
  });
});
