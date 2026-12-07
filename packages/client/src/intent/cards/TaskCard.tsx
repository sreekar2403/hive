import { X } from "lucide-react";
import { Badge, Button, IconButton } from "../../components/ui";

/**
 * The task the composer has read out of the sentence.
 *
 * A task is a card on the board and nothing more — no model runs it until
 * somebody picks it up, which is what the board is for.
 */
export function TaskCard({
  title,
  onCreate,
  onDismiss,
  creating,
  disabledReason,
  dismissLabel = "Keep this as a message",
}: {
  title: string;
  onCreate: () => void;
  onDismiss: () => void;
  creating: boolean;
  disabledReason?: string | null;
  dismissLabel?: string;
}) {
  return (
    <div className="rounded-lg border border-line bg-surface-2 px-3 py-2.5 flex items-center gap-2">
      <Badge tone="accent">Task</Badge>
      <span className="text-[13px] text-ink truncate flex-1 min-w-0">
        {title}
      </span>
      {disabledReason ? (
        <span className="text-[11px] text-faint">{disabledReason}</span>
      ) : null}
      <Button
        size="sm"
        variant="primary"
        onClick={onCreate}
        disabled={creating || Boolean(disabledReason)}
      >
        {creating ? "Adding…" : "Add to board"}
      </Button>
      <IconButton
        size="sm"
        onClick={onDismiss}
        aria-label={dismissLabel}
        title={dismissLabel}
      >
        <X className="size-3.5" />
      </IconButton>
    </div>
  );
}
