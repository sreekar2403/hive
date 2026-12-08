import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import {
  appEnvironment,
  serverEntryPath,
  startHiveServer,
  type HiveServerModule,
} from "./server";

/**
 * Starting the server from the desktop app.
 *
 * The app's whole job, once it is installed, is to start Hive's server
 * and find out where it went. These are the decisions that decide
 * whether it does.
 */

/** The environment keys the app sets, so a test can put them back. */
const TOUCHED = [
  "HIVE_DATA_DIR",
  "HIVE_CONFIG_PATH",
  "HIVE_INSTALLED_APP",
] as const;

const saved = new Map<string, string | undefined>();

afterEach(() => {
  for (const key of TOUCHED) {
    const value = saved.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  saved.clear();
});

function rememberEnvironment() {
  for (const key of TOUCHED) saved.set(key, process.env[key]);
}

/** A server module that answers without starting anything. */
function fakeModule(
  overrides: Partial<HiveServerModule> = {},
): HiveServerModule & { stopped: boolean } {
  const module = {
    stopped: false,
    startHiveServer: async () => ({
      port: 4321,
      url: "http://127.0.0.1:4321",
      stop: () => {
        module.stopped = true;
      },
    }),
    ...overrides,
  };
  return module;
}

describe("serverEntryPath", () => {
  it("finds the server inside the packaged app", () => {
    expect(serverEntryPath("C:\\app\\resources\\app.asar", true)).toBe(
      path.join("C:\\app\\resources\\app.asar", "server", "start.js"),
    );
  });

  it("finds the built server in a checkout", () => {
    expect(
      serverEntryPath(path.join("repo", "packages", "client"), false),
    ).toBe(path.join("repo", "packages", "server", "dist", "start.js"));
  });
});

describe("appEnvironment", () => {
  it("puts the data where the user can keep it", () => {
    const env = appEnvironment("/data/Hive");
    expect(env.HIVE_DATA_DIR).toBe("/data/Hive");
    expect(env.HIVE_CONFIG_PATH).toBe(
      path.join("/data/Hive", "hive.config.json"),
    );
  });

  it("tells the server that the app owns updates", () => {
    expect(appEnvironment("/data/Hive").HIVE_INSTALLED_APP).toBe("1");
  });

  it("keeps the extra environment it is given", () => {
    const env = appEnvironment("/data/Hive", { HIVE_DB_PATH: "/tmp/hive.db" });
    expect(env.HIVE_DB_PATH).toBe("/tmp/hive.db");
  });
});

describe("startHiveServer", () => {
  it("starts the server and says where it ended up", async () => {
    rememberEnvironment();
    const module = fakeModule();

    const server = await startHiveServer({
      dataDir: "/data/Hive",
      appRoot: "/app",
      loadServer: () => module,
    });

    expect(server.url).toBe("http://127.0.0.1:4321");
    expect(server.port).toBe(4321);
  });

  it("sets the data directory before the server is loaded", async () => {
    rememberEnvironment();
    let seen: string | undefined;

    await startHiveServer({
      dataDir: "/data/Hive",
      appRoot: "/app",
      loadServer: () => {
        seen = process.env.HIVE_DATA_DIR;
        return fakeModule();
      },
    });

    expect(seen).toBe("/data/Hive");
    expect(process.env.HIVE_CONFIG_PATH).toBe(
      path.join("/data/Hive", "hive.config.json"),
    );
    expect(process.env.HIVE_INSTALLED_APP).toBe("1");
  });

  it("carries on when no agent CLI is installed", async () => {
    rememberEnvironment();
    let asked: { requireHarnesses?: boolean } | undefined;

    await startHiveServer({
      dataDir: "/data/Hive",
      appRoot: "/app",
      loadServer: () =>
        fakeModule({
          startHiveServer: async (options) => {
            asked = options;
            return {
              port: 4321,
              url: "http://127.0.0.1:4321",
              stop: () => {},
            };
          },
        }),
    });

    expect(asked?.requireHarnesses).toBe(false);
  });

  it("stops the server it started", async () => {
    rememberEnvironment();
    const module = fakeModule();

    const server = await startHiveServer({
      dataDir: "/data/Hive",
      appRoot: "/app",
      loadServer: () => module,
    });
    server.stop();

    expect(module.stopped).toBe(true);
  });

  it("says where the server was when it cannot be loaded", async () => {
    rememberEnvironment();

    await expect(
      startHiveServer({
        dataDir: "/data/Hive",
        appRoot: "/app",
        loadServer: () => {
          throw new Error("Cannot find module 'express'");
        },
      }),
    ).rejects.toThrow(/Cannot find module 'express'/);
  });
});
