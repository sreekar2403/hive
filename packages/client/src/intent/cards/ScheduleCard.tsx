import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { Badge, Button, IconButton, Input } from "../../components/ui";
import { API } from "../../lib/api";

/**
 * The schedule the composer has read out of the sentence.
 *
 * The cron expression is editable, because the sentence is not always the
 * whole truth. The server is the authority on when the thing actually
 * fires, so the next runs come from there rather than from a guess here.
 */

interface Preview {
  cron: string;
  nextRuns: number[];
  cronSummary: string | null;
}

export function ScheduleCard({
  title,
  cron,
  label,
  committed,
  onCronChange,
  onCreate,
  onDismiss,
  creating,
  dismissLabel = "Keep this as a message",
}: {
  title: string;
  cron: string;
  label: string;
  committed: boolean;
  onCronChange: (cron: string) => void;
  onCreate: () => void;
  onDismiss: () => void;
  creating: boolean;
  dismissLabel?: string;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [failure, setFailure] = useState<{ cron: string; error: string } | null>(
    null,
  );

  const expression = cron.trim();

  useEffect(() => {
    if (!expression) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const data = await API.get<{
          nextRuns: number[];
          cronSummary: string | null;
        }>(`/api/schedules/preview?cron=${encodeURIComponent(expression)}`, {
          signal: controller.signal,
        });
        setPreview({ cron: expression, ...data });
        setFailure(null);
      } catch (err) {
        setPreview(null);
        setFailure({
          cron: expression,
          error:
            err instanceof Error
              ? err.message
              : "That schedule will not run.",
        });
      }
    }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [expression]);

  // The answer belongs to the expression it was asked about; a newer one
  // has not been checked yet.
  const shown = preview?.cron === expression ? preview : null;
  const problem = failure?.cron === expression ? failure.error : null;

  return (
    <div className="rounded-lg border border-line bg-surface-2 px-3 py-2.5 flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Badge tone="accent">Schedule</Badge>
        <span className="text-[13px] text-ink truncate flex-1 min-w-0">
          {title}
        </span>
        <IconButton
          size="sm"
          onClick={onDismiss}
          aria-label={dismissLabel}
          title={dismissLabel}
        >
          <X className="size-3.5" />
        </IconButton>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[12px] text-muted">{label}</span>
        <Input
          value={cron}
          onChange={(e) => onCronChange(e.target.value)}
          placeholder="0 9 * * *"
          aria-label="Cron expression"
          className="h-7 w-44 font-mono text-[12px]"
        />
        <Button
          size="sm"
          variant="primary"
          onClick={onCreate}
          disabled={!committed || creating}
        >
          {creating ? "Creating…" : "Create schedule"}
        </Button>
      </div>

      {problem ? (
        <p className="text-[11px] text-danger">{problem}</p>
      ) : shown?.nextRuns.length ? (
        <p className="text-[11px] text-faint">
          Next: {shown.nextRuns.slice(0, 3).map(formatRun).join(" · ")}
        </p>
      ) : expression ? (
        <p className="text-[11px] text-faint">Checking when this fires…</p>
      ) : (
        <p className="text-[11px] text-faint">
          Add a cron expression to make this a schedule.
        </p>
      )}
    </div>
  );
}

/** A fire time, said the way a person would say it. */
function formatRun(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
