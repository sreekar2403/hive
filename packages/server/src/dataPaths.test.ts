import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cacheDir, configFilePath, dataDir, databaseFile } from "./dataPaths";

/**
 * Where Hive keeps its data.
 *
 * A checkout keeps it in the checkout. The installed app cannot — the
 * install directory is read-only and gets replaced by updates — so it
 * says where its data lives. These are the two answers that have to
 * agree, or the app writes its config to one place and its history to
 * another.
 */

const ENV = ["HIVE_DATA_DIR", "HIVE_CONFIG_PATH", "HIVE_DB_PATH"];

afterEach(() => {
  for (const key of ENV) delete process.env[key];
});

describe("configFilePath", () => {
  it("is the file next to where Hive was started", () => {
    expect(configFilePath()).toBe(path.join(process.cwd(), "hive.config.json"));
  });

  it("follows HIVE_CONFIG_PATH when the app says where it lives", () => {
    process.env.HIVE_CONFIG_PATH = path.join("C:", "data", "hive.config.json");
    expect(configFilePath()).toBe(path.join("C:", "data", "hive.config.json"));
  });

  it("lets an explicit path win over the environment", () => {
    process.env.HIVE_CONFIG_PATH = path.join(
      "C:",
      "from-env",
      "hive.config.json",
    );
    expect(
      configFilePath(path.join("C:", "explicit", "hive.config.json")),
    ).toBe(path.join("C:", "explicit", "hive.config.json"));
  });
});

describe("dataDir", () => {
  it("follows HIVE_DATA_DIR", () => {
    process.env.HIVE_DATA_DIR = path.join("C:", "data", "hive");
    expect(dataDir()).toBe(path.join("C:", "data", "hive"));
  });
});

describe("databaseFile", () => {
  it("lives under the data directory when there is one", () => {
    // Under vitest the database is in memory, which would hide the path.
    const vitest = process.env.VITEST;
    delete process.env.VITEST;
    try {
      process.env.HIVE_DATA_DIR = path.join("C:", "data", "hive");
      expect(databaseFile()).toBe(
        path.join("C:", "data", "hive", "storage", "cache", "hive.db"),
      );
    } finally {
      if (vitest) process.env.VITEST = vitest;
    }
  });

  it("follows HIVE_DB_PATH when it is set explicitly", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hive-db-"));
    try {
      process.env.HIVE_DATA_DIR = path.join("C:", "data", "hive");
      process.env.HIVE_DB_PATH = path.join(dir, "elsewhere", "hive.db");
      expect(databaseFile()).toBe(path.join(dir, "elsewhere", "hive.db"));
      // The folder is made for it: a smoke test should not have to.
      expect(fs.existsSync(path.join(dir, "elsewhere"))).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("cacheDir", () => {
  it("is the configured directory in a checkout", () => {
    expect(cacheDir("./.hive-cache")).toBe("./.hive-cache");
  });

  it("is inside the data directory when the app says where it lives", () => {
    process.env.HIVE_DATA_DIR = path.join("C:", "data", "hive");
    expect(cacheDir("./.hive-cache")).toBe(
      path.join("C:", "data", "hive", ".hive-cache"),
    );
  });
});
