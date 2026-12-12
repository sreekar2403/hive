import { useEffect, useState } from "react";
import { Download, X } from "lucide-react";

/**
 * "Update ready — restart to install."
 *
 * The installed app downloads a new version in the background and waits.
 * It never restarts on its own: Hive is frequently mid-task, and an app
 * that restarts itself under a running agent loses the task. So the
 * decision is the person's, and this is where they make it.
 *
 * A checkout run never sees this — there, the server's own notice says
 * "git pull", because that is what a checkout needs.
 */
interface ReadyUpdate {
  version: string;
  releaseNotes: string | null;
}

export function AppUpdateNotice() {
  const [update, setUpdate] = useState<ReadyUpdate | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const bridge = window.electronAPI;
    if (!bridge?.onUpdateReady) return;
    bridge.onUpdateReady((payload) => {
      const ready = payload as Partial<ReadyUpdate>;
      setUpdate({
        version: ready.version ?? "a new version",
        releaseNotes: ready.releaseNotes ?? null,
      });
    });
  }, []);

  if (!update || dismissed) return null;

  return (
    <div className="fixed bottom-5 right-5 z-50 w-[340px] rounded-xl border border-accent-line bg-bg-elevated p-4 shadow-lg">
      <div className="flex items-start gap-3">
        <Download className="mt-0.5 size-4 shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-ink">
            Update ready — restart to install
          </p>
          <p className="mt-1 text-[12.5px] text-muted">
            Hive {update.version} has been downloaded. Restart when you are not
            mid-task; running agents finish on the version they started on.
          </p>
          {update.releaseNotes ? (
            <p className="mt-2 text-[11px] leading-snug text-muted whitespace-pre-wrap line-clamp-4 border-t border-line pt-2">
              {update.releaseNotes}
            </p>
          ) : null}
          <div className="mt-3 flex items-center gap-2">
            <button
              onClick={() => window.electronAPI?.installUpdate?.()}
              className="rounded-md bg-accent px-3 py-1.5 text-[12.5px] font-medium text-bg transition-opacity hover:opacity-90"
            >
              Restart and install
            </button>
            <button
              onClick={() => setDismissed(true)}
              className="rounded-md px-2 py-1.5 text-[12.5px] text-muted transition-colors hover:text-ink"
              aria-label="Dismiss"
            >
              Later
            </button>
          </div>
        </div>
        <button
          onClick={() => setDismissed(true)}
          className="shrink-0 text-muted transition-colors hover:text-ink"
          aria-label="Dismiss"
        >
          <X className="size-4" />
        </button>
      </div>
    </div>
  );
}
