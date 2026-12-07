import { useEffect, useState } from "react";
import { API } from "../../lib/api";

/**
 * The composer's routing ghost preview.
 *
 * While you type, Hive can say which agent the prompt looks like it wants —
 * as an advisory hint, never a promise. The server answers from the
 * router's deterministic layers only, so this costs nothing but a request:
 * no model is asked anything while you type.
 */

/** What the server says a prompt would be routed to. */
export interface RoutePreview {
  harness: string;
  model: string;
  category: string | null;
  strategy: string | null;
  reasoning: string;
  confidence: number | null;
}

export interface PreviewState {
  /** The prompt the answers belong to. */
  text: string | null;
  /** The answer on screen. */
  shown: RoutePreview | null;
  /** A challenger that has won once and needs a second win to take over. */
  candidate: RoutePreview | null;
}

/** Below this many characters there is nothing to say anything about. */
const MIN_CHARS = 4;

/** How long the keyboard has to be still before the question is asked. */
const DEBOUNCE_MS = 500;

/**
 * Whether two prompts are the same one being edited.
 *
 * Typing grows a prompt and deleting shrinks it, so a prompt that is a
 * prefix of the other is the same sentence at a different moment. Anything
 * else is a different sentence — the badge was hidden while the composer
 * was empty, so nothing on screen is out of date when a new one starts.
 */
export function samePrompt(a: string | null, b: string): boolean {
  if (a === null) return false;
  return a.startsWith(b) || b.startsWith(a);
}

/**
 * The calm-UI rule: a new answer only replaces the one on screen once it
 * has won twice in a row.
 *
 * Typing changes the answer from one keystroke to the next, so a badge that
 * swapped on every answer would flicker. Two consecutive wins is enough to
 * feel deliberate and short enough to still feel live.
 */
export function nextPreview(
  state: PreviewState,
  incoming: RoutePreview,
  text: string,
): PreviewState {
  // A different prompt starts from a clean slate.
  if (!samePrompt(state.text, text)) {
    return { text, shown: incoming, candidate: null };
  }

  const shown = state.shown;
  if (!shown) return { text, shown: incoming, candidate: null };
  if (incoming.harness === shown.harness) {
    return { text, shown: incoming, candidate: null };
  }
  if (state.candidate && state.candidate.harness === incoming.harness) {
    return { text, shown: incoming, candidate: null };
  }
  return { text, shown, candidate: incoming };
}

/**
 * Asks the server what a prompt would be routed to, once the typing pauses.
 *
 * Returns null when there is nothing worth showing: too short a prompt, a
 * pinned harness (the user has already chosen), or a failed request.
 */
export function useRoutingPreview(
  prompt: string,
  projectId: string | null,
  enabled: boolean,
): RoutePreview | null {
  const [state, setState] = useState<PreviewState>({
    text: null,
    shown: null,
    candidate: null,
  });

  const text = prompt.trim();
  const worthAsking = enabled && text.length >= MIN_CHARS;

  useEffect(() => {
    if (!enabled || text.length < MIN_CHARS) return;

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const incoming = await API.post<RoutePreview>(
          "/api/routing/preview",
          { prompt: text, projectId },
          { signal: controller.signal },
        );
        setState((current) => nextPreview(current, incoming, text));
      } catch {
        // A preview that failed is not worth a badge, and the next pause
        // will ask again anyway.
      }
    }, DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, projectId, enabled]);

  // The last answer stays on screen while the next one is being decided —
  // that is the whole point of the two-wins rule. It is only hidden when
  // there is nothing to be a preview *of*.
  return worthAsking ? state.shown : null;
}
