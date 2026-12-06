import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { SharedMemory } from "./sharedMemory";
import { createDefaultConfig, type Config } from "./config";

/**
 * Session ids and keys become filesystem path segments, so the rejection of
 * "." / ".." / absolute-ish ids is a security boundary, not an edge case:
 * a caller that could write outside the cache directory could overwrite
 * anything the server can write. The tests below treat it as one.
 */
describe("SharedMemory", () => {
  let dir: string;
  let config: Config;
  let memory: SharedMemory;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hive-mem-"));
    config = createDefaultConfig();
    config.storage.cacheDir = dir;
    memory = new SharedMemory(config);
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("round-trips a value and reports null for a missing key", async () => {
    await memory.set("s1", "greeting", "hello");
    const entry = await memory.get("s1", "greeting");
    expect(entry).toMatchObject({
      key: "greeting",
      value: "hello",
      sessionId: "s1",
    });
    expect(entry?.createdAt).toBeGreaterThan(0);
    expect(entry?.updatedAt).toBeGreaterThan(0);

    expect(await memory.get("s1", "absent")).toBeNull();
  });

  it("returns null rather than throwing on a corrupt entry", async () => {
    await memory.set("s1", "greeting", "hello");
    const file = path.join(dir, "s1", "greeting.json");
    fs.writeFileSync(file, "{not json");

    expect(await memory.get("s1", "greeting")).toBeNull();
  });

  it("deletes an entry, and a second delete is a no-op", async () => {
    await memory.set("s1", "a", "1");
    await memory.delete("s1", "a");
    expect(await memory.get("s1", "a")).toBeNull();

    await expect(memory.delete("s1", "a")).resolves.toBeUndefined();
  });

  it("lists a session's entries newest-first and skips non-JSON files", async () => {
    await memory.set("s1", "older", "1");
    await new Promise((r) => setTimeout(r, 5));
    await memory.set("s1", "newer", "2");
    fs.writeFileSync(path.join(dir, "s1", "notes.txt"), "ignored");

    const entries = await memory.list("s1");
    expect(entries.map((e) => e.key)).toEqual(["newer", "older"]);
  });

  it("skips a corrupt JSON file while listing instead of failing", async () => {
    await memory.set("s1", "good", "1");
    fs.writeFileSync(path.join(dir, "s1", "bad.json"), "{broken");

    const entries = await memory.list("s1");
    expect(entries.map((e) => e.key)).toEqual(["good"]);
  });

  it("lists nothing for a session that has never been used", async () => {
    expect(await memory.list("never-seen")).toEqual([]);
    expect(await memory.getSessionFiles("never-seen")).toEqual([]);
  });

  it("summarises every session with entries, ignoring stray files", async () => {
    await memory.set("s1", "a", "12345");
    await new Promise((r) => setTimeout(r, 5));
    await memory.set("s2", "b", "12");
    fs.writeFileSync(path.join(dir, "loose-file.txt"), "not a session");

    const sessions = await memory.listSessions();
    // Newest activity first: s2 was written after s1.
    expect(sessions.map((s) => s.sessionId)).toEqual(["s2", "s1"]);
    expect(sessions[0]).toMatchObject({ entryCount: 1, totalSize: 2 });
    expect(sessions[1]).toMatchObject({ entryCount: 1, totalSize: 5 });
    expect(sessions[0].lastModified).toBeGreaterThanOrEqual(
      sessions[1].lastModified,
    );
  });

  it("reports no sessions when the cache directory is empty", async () => {
    expect(await memory.listSessions()).toEqual([]);
  });

  it("deletes a whole session directory, and tolerates a missing one", async () => {
    await memory.set("s1", "a", "1");
    await memory.deleteSession("s1");
    expect(await memory.list("s1")).toEqual([]);

    await expect(memory.deleteSession("s1")).resolves.toBeUndefined();
  });

  it("rejects ids that are not safe path segments", async () => {
    const badIds = ["..", ".", "a/b", "a\\b", "/abs", "has space", ""];

    for (const id of badIds) {
      await expect(memory.set(id, "k", "v")).rejects.toThrow(
        /Invalid sessionId/,
      );
      await expect(memory.get(id, "k")).rejects.toThrow(/Invalid sessionId/);
      await expect(memory.list(id)).rejects.toThrow(/Invalid sessionId/);
    }

    // A safe sessionId still guards against an unsafe *key*.
    await expect(memory.set("s1", "../escape", "v")).rejects.toThrow(
      /Invalid key/,
    );
    await expect(memory.get("s1", "..")).rejects.toThrow(/Invalid key/);
  });

  it("keeps rejected ids from creating anything on disk", async () => {
    await expect(memory.set("..", "k", "v")).rejects.toThrow();
    expect(fs.readdirSync(dir)).toEqual([]);
  });
});
