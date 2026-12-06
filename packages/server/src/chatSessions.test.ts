import { describe, it, expect, beforeEach } from "vitest";
import { getDb } from "./db/database";
import {
  ensureSession,
  getSession,
  appendMessage,
  recentMessages,
} from "./chatSessions";

/**
 * History is what the harness is shown, so ordering and the 200-message tail
 * are the contract: a conversation that starts over, or hands the model the
 * wrong window, is a wrong answer rather than a cosmetic bug.
 */
describe("chat sessions", () => {
  beforeEach(() => {
    // ensureTables() only runs on first use inside the module, so touch it
    // before deleting — otherwise the tables do not exist yet.
    getSession("__warmup__");
    const db = getDb();
    db.exec("DELETE FROM chat_messages");
    db.exec("DELETE FROM chat_sessions");
  });

  it("creates a session on first sight and reuses it afterwards", () => {
    const first = ensureSession("s1", "p1");
    expect(first.id).toBe("s1");
    expect(first.projectId).toBe("p1");
    expect(first.messages).toEqual([]);

    const again = ensureSession("s1", "other-project");
    expect(again.id).toBe("s1");
    // The first project to claim the session keeps it.
    expect(again.projectId).toBe("p1");
    expect(again.createdAt).toBe(first.createdAt);
  });

  it("returns null for a session that does not exist", () => {
    expect(getSession("never-seen")).toBeNull();
  });

  it("accepts a null project id", () => {
    expect(ensureSession("s2", null).projectId).toBeNull();
  });

  it("appends messages and refreshes the session timestamp", async () => {
    ensureSession("s1", null);
    const before = getSession("s1")!.updatedAt;
    await new Promise((r) => setTimeout(r, 2));

    appendMessage("s1", { role: "user", content: "hello" });
    appendMessage("s1", {
      role: "assistant",
      content: "hi",
      taskId: "t1",
      status: "done",
    });

    const session = getSession("s1")!;
    expect(session.updatedAt).toBeGreaterThanOrEqual(before);
    expect(session.messages).toHaveLength(2);
    expect(session.messages[0]).toMatchObject({
      role: "user",
      content: "hello",
      taskId: null,
      status: null,
    });
    expect(session.messages[1]).toMatchObject({
      role: "assistant",
      content: "hi",
      taskId: "t1",
      status: "done",
    });
    // Oldest first — the order a harness reads a transcript in.
    expect(session.messages[0].id).toBeLessThan(session.messages[1].id);
  });

  it("returns the tail oldest-first, capped at the limit", () => {
    ensureSession("s1", null);
    for (let i = 0; i < 5; i++) {
      appendMessage("s1", { role: "user", content: `msg-${i}` });
    }

    const tail = recentMessages("s1", 3);
    expect(tail.map((m) => m.content)).toEqual(["msg-2", "msg-3", "msg-4"]);
    expect(recentMessages("no-such-session")).toEqual([]);
  });

  it("defaults to the ten most recent messages", () => {
    ensureSession("s1", null);
    for (let i = 0; i < 15; i++) {
      appendMessage("s1", { role: "user", content: `msg-${i}` });
    }
    const recent = recentMessages("s1");
    expect(recent).toHaveLength(10);
    expect(recent[0].content).toBe("msg-5");
    expect(recent[9].content).toBe("msg-14");
  });

  it("keeps messages separate per session", () => {
    ensureSession("s1", null);
    ensureSession("s2", null);
    appendMessage("s1", { role: "user", content: "only-s1" });
    appendMessage("s2", { role: "user", content: "only-s2" });

    expect(recentMessages("s1").map((m) => m.content)).toEqual(["only-s1"]);
    expect(recentMessages("s2").map((m) => m.content)).toEqual(["only-s2"]);
  });

  it("stores an empty string when content is missing", () => {
    ensureSession("s1", null);
    appendMessage("s1", {
      role: "assistant",
      content: undefined as unknown as string,
    });
    expect(recentMessages("s1")[0].content).toBe("");
  });
});
