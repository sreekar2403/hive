import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  CLI_MISSING_MESSAGE,
  hiveServerCommand,
  parseListening,
  parseMode,
  startHiveServer,
} from "./server";

/**
 * Starting the server from the desktop app.
 *
 * The app's whole job, once it is installed, is to start Hive's server
 * and find out where it went. These are the decisions that decide
 * whether it does.
 */

/** A child process that answers like the `hive` CLI. */
class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  pid = 4242;
  exitCode: number | null = null;
  signalCode: string | null = null;
  killed = false;

  kill(): boolean {
    this.killed = true;
    this.exitCode = 0;
    return true;
  }
}

function fakeSpawn(child: FakeChild) {
  return (() => child) as unknown as typeof import("node:child_process").spawn;
}

describe("parseListening", () => {
  it("reads the address the CLI announced", () => {
    expect(parseListening("HIVE_LISTENING http://127.0.0.1:3017")).toBe(
      "http://127.0.0.1:3017",
    );
  });

  it("ignores the lines around it", () => {
    expect(
      parseListening("hive HIVE_LISTENING http://127.0.0.1:3017"),
    ).toBeNull();
    expect(
      parseListening("Hive server running on http://127.0.0.1:3017"),
    ).toBeNull();
    expect(parseListening("")).toBeNull();
    expect(parseListening(undefined as unknown as string)).toBeNull();
  });

  it("ignores an address with no port", () => {
    expect(parseListening("HIVE_LISTENING http://127.0.0.1")).toBeNull();
  });

  it("ignores something that is not an address", () => {
    expect(parseListening("HIVE_LISTENING not-a-url")).toBeNull();
  });
});

describe("parseMode", () => {
  it("reads whether the CLI started the server", () => {
    expect(parseMode("HIVE_SERVER_MODE started")).toBe("started");
    expect(parseMode("HIVE_SERVER_MODE attached")).toBe("attached");
  });

  it("ignores anything else", () => {
    expect(parseMode("HIVE_SERVER_MODE maybe")).toBeNull();
    expect(parseMode("HIVE_SERVER_MODE")).toBeNull();
    expect(parseMode("")).toBeNull();
  });
});

describe("hiveServerCommand", () => {
  it("runs the hive command", () => {
    const command = hiveServerCommand("linux");
    expect(command.command).toBe("hive");
    expect(command.args).toEqual(["server"]);
  });

  it("goes through the shell on Windows", () => {
    // npm link installs a .cmd shim, and Node will not execute a batch
    // file directly.
    expect(hiveServerCommand("win32").options.shell).toBe(true);
  });
});

describe("startHiveServer", () => {
  it("resolves with the address and the mode", async () => {
    const child = new FakeChild();
    const promise = startHiveServer({
      spawnFn: fakeSpawn(child),
      command: hiveServerCommand("linux"),
    });

    child.stdout.write("HIVE_LISTENING http://127.0.0.1:3017\n");
    child.stdout.write("HIVE_SERVER_MODE started\n");

    const server = await promise;
    expect(server.url).toBe("http://127.0.0.1:3017");
    expect(server.mode).toBe("started");
  });

  it("waits for the mode line before it says the server is ready", async () => {
    const child = new FakeChild();
    let settled = false;
    const promise = startHiveServer({
      spawnFn: fakeSpawn(child),
      command: hiveServerCommand("linux"),
    }).then((server) => {
      settled = true;
      return server;
    });

    child.stdout.write("HIVE_LISTENING http://127.0.0.1:3017\n");
    await new Promise((r) => setTimeout(r, 10));
    expect(settled).toBe(false);

    child.stdout.write("HIVE_SERVER_MODE started\n");
    await promise;
    expect(settled).toBe(true);
  });

  it("accepts a CLI that attached and then let go", async () => {
    const child = new FakeChild();
    const promise = startHiveServer({
      spawnFn: fakeSpawn(child),
      command: hiveServerCommand("linux"),
    });

    child.stdout.write("HIVE_LISTENING http://127.0.0.1:3001\n");
    child.stdout.write("HIVE_SERVER_MODE attached\n");
    child.exitCode = 0;
    child.emit("exit", 0);

    const server = await promise;
    expect(server.url).toBe("http://127.0.0.1:3001");
    expect(server.mode).toBe("attached");
  });

  it("explains that the CLI is missing when it cannot be run", async () => {
    const child = new FakeChild();
    const promise = startHiveServer({
      spawnFn: fakeSpawn(child),
      command: hiveServerCommand("linux"),
    });

    child.emit("error", new Error("spawn hive ENOENT"));

    await expect(promise).rejects.toThrow(CLI_MISSING_MESSAGE);
  });

  it("shows the CLI's own error when it stops early", async () => {
    const child = new FakeChild();
    const promise = startHiveServer({
      spawnFn: fakeSpawn(child),
      command: hiveServerCommand("linux"),
    });

    child.stderr.write("Error: no harnesses available\n");
    child.exitCode = 1;
    child.emit("exit", 1);

    await expect(promise).rejects.toThrow(/no harnesses available/);
  });

  it("gives up rather than waiting forever", async () => {
    const child = new FakeChild();
    const promise = startHiveServer({
      spawnFn: fakeSpawn(child),
      command: hiveServerCommand("linux"),
      timeoutMs: 20,
    });

    await expect(promise).rejects.toThrow(/did not report an address/);
    expect(child.killed).toBe(true);
  });
});
