import { startHiveServer } from "./start";

/**
 * The `hive server` entry point.
 *
 * All the work is in start.ts, so the desktop app can start the same
 * server without a console, a shell or a `hive` command on the PATH.
 * This file is only the CLI around it.
 */
async function main() {
  const server = await startHiveServer({ requireHarnesses: true });

  console.log(
    `Hive started with ${server.harnessIds.length} harnesses: ${server.harnessIds.join(", ")}`,
  );

  // Graceful shutdown
  const shutdown = () => {
    console.log("Shutting down...");
    server.stop();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(
    "Failed to start Hive:",
    err instanceof Error ? err.message : err,
  );
  process.exit(1);
});
