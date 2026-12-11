import { describe, expect, it, vi } from "vitest";
import { apiVersionShim } from "./apiVersion";

/**
 * The shim mounts at `/api`, so Express strips that prefix from `req.path`.
 * Checking the stripped path against `/api/v1` never matches — every
 * versioned request was rewritten to `/api/v1/v1/...` and redirected in an
 * endless loop (found by live smoke test, 2026-12-11). These cases pin the
 * originalUrl-based check and the mandatory `next()` call.
 */

function run(originalUrl: string) {
  const req = { originalUrl } as Parameters<typeof apiVersionShim>[0];
  const res = { redirect: vi.fn() } as unknown as Parameters<
    typeof apiVersionShim
  >[1];
  const next = vi.fn();
  apiVersionShim(req, res, next as never);
  return { res, next };
}

describe("apiVersionShim", () => {
  it("passes versioned requests through exactly once", () => {
    const { res, next } = run("/api/v1/capacity");
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.redirect).not.toHaveBeenCalled();
  });

  it("passes the bare /api/v1 path through", () => {
    const { res, next } = run("/api/v1");
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.redirect).not.toHaveBeenCalled();
  });

  it("redirects pre-v1 paths to their versioned equivalent, query intact", () => {
    const { res, next } = run("/api/capacity?limit=3");
    expect(next).not.toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith(
      308,
      "/api/v1/capacity?limit=3",
    );
  });

  it("does not mistake a lookalike prefix for the version segment", () => {
    const { res, next } = run("/api/v1beta/capacity");
    expect(next).not.toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith(
      308,
      "/api/v1/v1beta/capacity",
    );
  });
});
