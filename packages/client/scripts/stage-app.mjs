import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

/**
 * Builds the directory electron-builder packs.
 *
 * Two things make this necessary.
 *
 * pnpm keeps its packages in a store and links to them; electron-builder
 * reads node_modules the way npm leaves it — one flat directory of real
 * packages. Point it at pnpm's layout and every dependency looks like a
 * package with no dependencies of its own, so the app ships without
 * express, without better-sqlite3, and without the updater's own
 * dependencies. This script assembles that flat tree itself, from the
 * versions the lockfile already pins, and nests a second version under
 * the package that needs it — npm's rule, and the reason a checkout with
 * both express 4 and express 5 still works.
 *
 * The server travels with the app: its compiled output, and the
 * dependencies it loads.
 */

const CLIENT = path.resolve(fileURLToPath(import.meta.url), "..", "..");
const REPO = path.resolve(CLIENT, "..", "..");

/**
 * The server's dependencies the app does not carry.
 *
 * The MCP SDK belongs to a script a person runs by hand from a checkout
 * (`dist/scripts/mcpServer.js`). The app has no command line, and the
 * SDK drags in a second copy of express — so it stays in the workspace
 * and out of the install.
 */
const SERVER_DEPENDENCIES_NOT_IN_THE_APP = new Set([
  "@modelcontextprotocol/sdk",
]);

/** Files that are noise in an install: maps, type declarations, tests. */
const NOISE = [/\.map$/, /\.d\.ts$/, /\.test\.(js|d\.ts)$/];

/** Copies a directory, following links: the app gets real files, not links. */
function copyDir(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true, dereference: true });
}

/** Copies a directory without the files an install has no use for. */
function copyTree(from, to, skip = () => false) {
  if (!fs.existsSync(from)) {
    throw new Error(
      `${from} is missing — build it first (pnpm run build, pnpm run electron:compile).`,
    );
  }
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (skip(source, entry)) continue;
    if (entry.isDirectory()) {
      copyTree(source, target, skip);
    } else {
      fs.copyFileSync(source, target);
    }
  }
}

/** Reads a package's own manifest. */
function manifest(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
}

/**
 * The directory a package's entry point belongs to.
 *
 * Node's resolution finds the file; the package is the directory above
 * it that carries a manifest with that name.
 */
function packageRootOf(dir, name) {
  for (;;) {
    const manifestPath = path.join(dir, "package.json");
    if (fs.existsSync(manifestPath)) {
      try {
        if (manifest(dir).name === name) return dir;
      } catch {
        // Not a manifest we can read; keep walking.
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Where a package keeps a dependency.
 *
 * Node's own rules first: the package's own node_modules, then the
 * directories above it. pnpm's store is laid out so that this finds the
 * copy the lockfile pinned for this package.
 */
function resolveDependency(pkgDir, name) {
  const requireFrom = createRequire(path.join(pkgDir, "__resolve__.js"));
  try {
    const entry = requireFrom.resolve(name);
    const root = packageRootOf(path.dirname(entry), name);
    if (root) return fs.realpathSync(root);
  } catch {
    // Fall through to the layout lookup below.
  }

  // Where pnpm puts a package's dependencies: beside it, or — for a
  // scoped package — one level further up.
  for (const candidate of [
    path.join(pkgDir, "node_modules", name),
    path.join(path.dirname(pkgDir), name),
    path.join(path.dirname(path.dirname(pkgDir)), name),
  ]) {
    if (fs.existsSync(path.join(candidate, "package.json"))) {
      return fs.realpathSync(candidate);
    }
  }
  return null;
}

/** The dependencies a package declares. */
function dependenciesOf(pkgDir) {
  return Object.keys(manifest(pkgDir).dependencies ?? {});
}

/**
 * Assembles a flat node_modules out of pnpm's store.
 *
 * The first version of a package seen is hoisted to the top; a package
 * that needs a different one gets it nested underneath itself, where
 * Node will find it first.
 */
export function assembleNodeModules(roots, nodeModulesDir) {
  const hoisted = new Map();

  function install(pkgDir, targetDir, seen) {
    copyDir(pkgDir, targetDir);
    if (seen.has(pkgDir)) return;
    const nextSeen = new Set(seen);
    nextSeen.add(pkgDir);

    for (const name of dependenciesOf(pkgDir)) {
      const depDir = resolveDependency(pkgDir, name);
      if (!depDir) continue; // an optional dependency that is not installed

      const current = hoisted.get(name);
      if (!current) {
        hoisted.set(name, depDir);
        install(depDir, path.join(nodeModulesDir, name), nextSeen);
      } else if (current === depDir) {
        continue; // the same copy is already at the top
      } else {
        // A different version: it goes underneath the package that wants
        // it, which is where Node looks first.
        install(depDir, path.join(targetDir, "node_modules", name), nextSeen);
      }
    }
  }

  for (const [name, dir] of roots) {
    if (!hoisted.has(name)) hoisted.set(name, dir);
    install(dir, path.join(nodeModulesDir, name), new Set());
  }

  return hoisted;
}

/** The client's production dependencies, as real directories. */
function clientDependencies(clientPkg, clientDir) {
  const roots = [];
  for (const name of Object.keys(clientPkg.dependencies ?? {})) {
    const dir = path.join(clientDir, "node_modules", name);
    if (!fs.existsSync(dir)) {
      throw new Error(`${name} is not installed — run pnpm install.`);
    }
    roots.push([name, fs.realpathSync(dir)]);
  }
  return roots;
}

/**
 * The server's runtime dependencies, as real directories.
 *
 * These are the server's own dependencies rather than the client's: the
 * server is a workspace package, and the app runs it from inside itself.
 */
function serverDependencies(serverDir) {
  const serverPkg = manifest(serverDir);
  const roots = [];
  for (const name of Object.keys(serverPkg.dependencies ?? {})) {
    if (SERVER_DEPENDENCIES_NOT_IN_THE_APP.has(name)) continue;
    const dir = path.join(serverDir, "node_modules", name);
    if (!fs.existsSync(dir)) {
      throw new Error(`${name} is not installed — run pnpm install.`);
    }
    roots.push([name, fs.realpathSync(dir)]);
  }
  return roots;
}

/**
 * Builds the staged application.
 *
 * Returns the directory electron-builder should pack.
 *
 * The directories it copies from can be pointed somewhere else, which is
 * how the test stages an app without needing a build: the dependencies
 * still come from the workspace, because those are what the test is
 * about.
 */
export function stageApp(options = {}) {
  const clientDir = options.clientDir ?? CLIENT;
  const serverDir = options.serverDir ?? path.join(REPO, "packages", "server");
  const stageDir = options.stageDir ?? path.join(CLIENT, ".stage-app");
  const clientPkg = manifest(clientDir);
  // `||`, not `??`: an empty version from CI is a bug upstream, but it
  // must degrade to the package version rather than stamp an empty
  // version into the staged manifest (artifact names and latest.yml
  // would silently break).
  const version =
    options.version || process.env.HIVE_APP_VERSION || clientPkg.version;

  const clientDist = options.clientDist ?? path.join(clientDir, "dist");
  const clientElectronDist =
    options.clientElectronDist ?? path.join(clientDir, "electron", "dist");
  const clientIcons =
    options.clientIcons ?? path.join(clientDir, "electron", "icons");
  const serverDist = options.serverDist ?? path.join(serverDir, "dist");

  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(stageDir, { recursive: true });

  // What the app is made of.
  copyTree(clientDist, path.join(stageDir, "dist"));
  copyTree(clientElectronDist, path.join(stageDir, "electron", "dist"));
  copyTree(clientIcons, path.join(stageDir, "electron", "icons"));

  // The server, without the script that needs a dependency the app does
  // not carry, and without the files an install has no use for.
  copyTree(
    serverDist,
    path.join(stageDir, "server"),
    (source) =>
      NOISE.some((pattern) => pattern.test(source)) ||
      /[\\/]scripts[\\/]mcpServer\./.test(source),
  );

  // What it needs to run. The server's dependencies come first: the
  // server's own code resolves them from the top of the tree, so its
  // version of a package is the one that belongs there.
  const serverRoots = serverDependencies(serverDir);
  const clientRoots = clientDependencies(clientPkg, clientDir);
  const roots = [
    ...serverRoots,
    ...clientRoots.filter(([name]) => !serverRoots.some(([n]) => n === name)),
  ];
  assembleNodeModules(roots, path.join(stageDir, "node_modules"));

  // The manifest electron-builder reads. It has to name the same
  // dependencies the tree holds, or the tree is ignored.
  const electronVersion = manifest(
    path.join(clientDir, "node_modules", "electron"),
  ).version;

  const build = {
    ...clientPkg.build,
    electronVersion,
    files: [...(clientPkg.build?.files ?? []), "server/**/*"],
    asarUnpack: ["**/*.node"],
    directories: {
      ...clientPkg.build?.directories,
      output: path.join(
        clientDir,
        clientPkg.build?.directories?.output ?? "release",
      ),
    },
  };

  fs.writeFileSync(
    path.join(stageDir, "package.json"),
    `${JSON.stringify(
      {
        name: clientPkg.name,
        version,
        description:
          clientPkg.description ?? "Multi-agent orchestration framework",
        author: clientPkg.author ?? "Hive",
        license: clientPkg.license,
        main: clientPkg.main,
        dependencies: Object.fromEntries(
          roots.map(([name, dir]) => [name, manifest(dir).version]),
        ),
        build,
      },
      null,
      2,
    )}\n`,
  );

  return stageDir;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  const stage = stageApp();
  console.log(`Staged the app in ${stage}`);
}
