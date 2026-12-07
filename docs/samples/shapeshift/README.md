# The shapeshift composer — what it does and how to see it

The composer reads what you type and turns it into the right thing: a
schedule card, a task card, or just a message. No model is involved — the
answer is there the moment the keyboard pauses.

Screenshots of every state below are in this folder.

---

## Run it

```bash
pnpm install
pnpm dev:server     # API on :3001
pnpm dev:client     # UI on :3000
```

Then open <http://localhost:3000/#/chat>.

> If `:3000` is busy, `pnpm dev:client` fails rather than starting on
> another port — that is the port problem this branch is meant to fix
> (see `docs/portless-installed-app-design.md`).

---

## The three things to type

### 1. A schedule card

Type:

```
every day at 9am run the report
```

A **SCHEDULE** card appears above the composer:

- the title, with the recurrence words and the time taken out
  ("run the report")
- an **editable cron expression** — `0 9 * * *`
- **Create schedule**
- the next three run times, computed by the server, not guessed

`01-schedule-card.png`

The cron is editable because the sentence is not always the whole truth.
Type a different expression and the next runs update. The server is the
authority on whether an expression is valid; if it is not, the card says so
in red rather than failing on submit.

### 2. A routing preview

Type something that is plainly a chat message:

```
write unit tests for the router
```

A quiet line appears under the composer:

```
Likely  opencode · test
```

`02-routing-badge.png`

This is **advisory, not a promise**. It says "likely", and it is computed
without calling a model — the rules, the learned hints and the semantic
match decide it, in that order. Nothing is sent to an LLM while you type.

The badge only swaps when the new answer wins twice in a row, so it does
not flicker while you are still typing a word. Start a new sentence and
the first answer shows immediately.

### 3. A task card

Type:

```
todo: fix the flaky test
```

A **TASK** card appears with **Add to board**. `03-task-card.png`

A weekday schedule works the same way:

```
every friday at 5pm ship the release notes
```

→ cron `0 17 * * 5`, label "Every friday at 17:00". `03b-friday-schedule.png`

---

## The keys

| Key             | What it does                                                                |
| --------------- | --------------------------------------------------------------------------- |
| **Enter**       | Creates the card — if the card is complete. Otherwise sends the message.    |
| **Shift+Enter** | Always a new line.                                                          |
| **Escape**      | Always puts the sentence back to plain text. The card goes; the words stay. |

A schedule is only complete once it has a real cron expression, so a
sentence the parser cannot read ("every 2 days at 9am") shows a card that
is **not** ready: Enter sends the message instead of creating something
half-formed.

Escape is sticky: the card stays down while you keep writing that same
sentence, and comes back when the words become a different sentence.

`04-after-escape.png` shows the sentence after Escape, with no card.

---

## The quick-create bar (Cmd+K)

Press **Cmd+K** (or Ctrl+K) anywhere.

A bar opens: _"Say what you want in one line. Enter creates it."_ It has
the same intelligence as the composer, but there is no conversation
attached — it makes things, it does not send messages.

Type a schedule, a task or a workflow and the matching card appears.
`05-palette-open.png`, `06-palette-schedule.png`, `07-palette-task.png`

The **Auto / Schedule / Task / Workflow** switch forces the reading when
the words do not say which one you mean.

---

## What it will not do

- **"the weekly report"** stays a message. A bare frequency word only
  counts as a recurrence when a time says when — otherwise it is a noun.
- **"the nightly broadcast was late"** stays a message, for the same
  reason.
- **"write unit tests for the router"** stays a message. Only explicit
  card requests become cards.
- **Nothing calls an LLM while you type.** The card layer and the routing
  preview are both deterministic and local. The routing preview stops
  before the model layers on purpose.

---

## How it is wired

| Piece                           | Where                                              |
| ------------------------------- | -------------------------------------------------- |
| What a sentence is              | `packages/client/src/intent/classify.ts`           |
| What a sentence means as a cron | `packages/client/src/intent/nlToCron.ts`           |
| The card draft                  | `packages/client/src/intent/draft.ts`              |
| Enter / Escape / Shift+Enter    | `packages/client/src/intent/state.ts`              |
| The routing badge               | `packages/client/src/pages/chat/routingPreview.ts` |
| The composer wiring             | `packages/client/src/pages/ChatPage.tsx`           |
| The Cmd+K bar                   | `packages/client/src/components/QuickCreate.tsx`   |
| The server's run times          | `GET /api/schedules/preview`                       |

The classifier asks the parser what a recurrence is rather than keeping a
second list of words. That is deliberate: two lists drift, and a drifted
list means a sentence the parser can read never becomes a card.
