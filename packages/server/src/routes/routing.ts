import { Router, Request, Response } from "express";
import { Orchestrator } from "../orchestrator";

const router: Router = Router();

/**
 * A preview of the route a prompt would get.
 *
 * The composer asks for this on every pause in typing, so it must be free:
 * the router's deterministic layers only — no classifier, no LLM. The answer
 * is advisory ("likely this harness"), not a promise: the real route may
 * still choose differently once a model has read the prompt.
 */
router.post("/preview", (req: Request, res: Response) => {
  const prompt = typeof req.body?.prompt === "string" ? req.body.prompt : "";
  if (!prompt.trim()) {
    return res.status(400).json({ error: "prompt is required" });
  }

  const projectId =
    typeof req.body?.projectId === "string" && req.body.projectId
      ? req.body.projectId
      : null;

  const orchestrator = Orchestrator.getActive();
  if (!orchestrator) {
    return res.status(503).json({ error: "Hive is still starting up" });
  }

  const decision = orchestrator.previewRouting(prompt, projectId);
  res.json({
    category: decision.category ?? null,
    harness: decision.harness,
    model: decision.model,
    strategy: decision.strategy ?? null,
    reasoning: decision.reasoning,
    confidence: decision.confidence ?? null,
  });
});

export default router;
