import path from "path";

/** Whether `target` is `root` itself or somewhere underneath it. */
export function isWithin(target: string, root: string): boolean {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * Whether `hive_run` may target `target` under `mcp.allowedRoots`.
 *
 * Deny-by-default: an empty list allows nothing. `hive_run` hands an MCP
 * client shell + git access to a repo, and the client is itself an LLM that
 * can be prompt-injected by repo content, so the only safe default for "no
 * roots configured" is deny — never unrestricted. (This was previously
 * allow-all for backward compatibility; see HIVE_V2_PLAN.md D14.)
 */
export function isAllowedRoot(target: string, roots: string[]): boolean {
  if (roots.length === 0) return false;
  return roots.some((root) => isWithin(target, path.resolve(root)));
}
