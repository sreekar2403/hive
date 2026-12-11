import type { NextFunction, Request, Response } from "express";

/**
 * Redirects pre-v1 `/api/*` calls to `/api/v1/*`, exactly once.
 *
 * The version check has to be made against the *original* URL. Mounted with
 * `app.use("/api", …)`, Express strips the mount prefix, so `req.path` is
 * `/v1/chat` — comparing that to `/api/v1` never matches, and a versioned
 * request gets rewritten to `/api/v1/v1/chat` and redirected again, forever.
 * And when the path *is* versioned the middleware must call `next()`;
 * merely returning would hang the request.
 *
 * 308 keeps the method and the body, so a POST survives the hop intact.
 */
export function apiVersionShim(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const path = req.originalUrl.split("?")[0];
  if (path === "/api/v1" || path.startsWith("/api/v1/")) {
    next();
    return;
  }
  res.redirect(308, req.originalUrl.replace(/^\/api/, "/api/v1"));
}
