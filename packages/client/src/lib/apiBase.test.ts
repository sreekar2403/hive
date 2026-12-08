import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_API_BASE, resolveApiBase } from "./apiBase";

/**
 * Where the client finds the Hive server.
 *
 * The address is resolved at runtime so one build works against any port.
 * The order matters: the desktop shell knows exactly where its server
 * went, the dev-server env var is a launcher's guess, and the default is
 * only right when nothing else knows better.
 */

afterEach(() => {
  delete (globalThis as { electronAPI?: unknown }).electronAPI;
  delete import.meta.env.VITE_API_BASE;
});

describe("resolveApiBase", () => {
  it("uses the shell's address when the desktop app provides one", () => {
    (globalThis as { electronAPI?: unknown }).electronAPI = {
      apiBase: "http://127.0.0.1:3017",
    };
    import.meta.env.VITE_API_BASE = "http://127.0.0.1:3001";
    expect(resolveApiBase()).toBe("http://127.0.0.1:3017");
  });

  it("uses the launcher's address when there is no shell", () => {
    import.meta.env.VITE_API_BASE = "http://127.0.0.1:3005";
    expect(resolveApiBase()).toBe("http://127.0.0.1:3005");
  });

  it("falls back to the usual port when nothing knows better", () => {
    expect(resolveApiBase()).toBe(DEFAULT_API_BASE);
  });

  it("ignores a shell that has no address", () => {
    (globalThis as { electronAPI?: unknown }).electronAPI = {};
    expect(resolveApiBase()).toBe(DEFAULT_API_BASE);
  });

  it("drops a trailing slash so paths do not double up", () => {
    (globalThis as { electronAPI?: unknown }).electronAPI = {
      apiBase: "http://127.0.0.1:3017/",
    };
    expect(resolveApiBase()).toBe("http://127.0.0.1:3017");
  });
});
