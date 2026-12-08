import * as path from "path";
import * as fs from "fs";

/**
 * Where Hive keeps its data.
 *
 * A checkout keeps its data in the checkout, which is what everybody has
 * always had. The installed app cannot: `%ProgramFiles%` is read-only,
 * and the app can be replaced by an update at any moment. So the app says
 * where its data lives — `HIVE_DATA_DIR` for the database and the cache,
 * `HIVE_CONFIG_PATH` for the config file — and everything that writes to
 * disk asks here first.
 *
 * Nothing changes for a checkout: with neither variable set, every path
 * is exactly what it was.
 */

/**
 * The checkout's root, which is where the data lives by default.
 *
 * Three levels up from this file: `packages/server/src` in a checkout,
 * `packages/server/dist` once compiled. Both are the same distance from
 * the root, so the compiled server finds the same place the source did.
 */
export function defaultDataDir(): string {
  return path.resolve(__dirname, "..", "..", "..");
}

/** The root of everything Hive writes: the database, the cache, the config. */
export function dataDir(): string {
  return process.env.HIVE_DATA_DIR || defaultDataDir();
}

/**
 * Where `hive.config.json` is read from and written to.
 *
 * An explicit path wins over the environment, which wins over the
 * checkout's default of "the file next to where I was started".
 */
export function configFilePath(explicit?: string): string {
  if (explicit) return explicit;
  if (process.env.HIVE_CONFIG_PATH) return process.env.HIVE_CONFIG_PATH;
  return path.join(process.cwd(), "hive.config.json");
}

/**
 * Whether the config path was chosen rather than guessed.
 *
 * A checkout guesses — "the file next to where I was started" — and a
 * warning about starting in the wrong folder is worth printing. An app
 * that says where its config lives is not drifting, so it gets no
 * warning.
 */
export function configPathIsExplicit(explicit?: string): boolean {
  return Boolean(explicit || process.env.HIVE_CONFIG_PATH);
}

/**
 * Where the shared-memory cache lives.
 *
 * The configured directory is a checkout thing — it is relative to the
 * checkout root, and a checkout is what it was written for. The installed
 * app has its own directory and its own cache inside it.
 */
export function cacheDir(configured: string): string {
  if (process.env.HIVE_DATA_DIR) return path.join(dataDir(), ".hive-cache");
  return configured;
}

/**
 * Where the SQLite database lives.
 *
 * `HIVE_DB_PATH` is the escape hatch — a smoke test or a second instance
 * points it somewhere of its own. Under vitest the database is in memory:
 * tests used to write into the project's real database, and several
 * worker processes opened the same WAL file at once.
 */
export function databaseFile(): string {
  if (process.env.HIVE_DB_PATH) {
    // The directory is made for it: a smoke test that points the database
    // somewhere new should not have to create the folder first.
    ensureDir(path.dirname(process.env.HIVE_DB_PATH));
    return process.env.HIVE_DB_PATH;
  }
  if (process.env.VITEST) return ":memory:";

  const dir = path.join(dataDir(), "storage", "cache");
  ensureDir(dir);
  return path.join(dir, "hive.db");
}

/** Creates a directory, and the ones above it, if they are not there. */
function ensureDir(dir: string): void {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    // A directory that cannot be made is reported when the database is
    // opened, with a better message than this could give.
  }
}
