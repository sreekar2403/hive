import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { assembleNodeModules, stageApp } from "./stage-app.mjs";

/**
 * Staging the app for electron-builder.
 *
 * The bug this guards against is quiet and fatal: electron-builder reads
 * node_modules the way npm leaves it, and pnpm does not leave it that
 * way. Point it at the workspace and the app ships without express,
 * without better-sqlite3, and without the updater's own dependencies —
 * and the updater fails at runtime, silently.
 */

/**
 * Writes a package into a fake pnpm store.
 *
 * pnpm keeps a package's dependencies beside it, inside the same store
 * entry, and that is where Node looks for them. The fixture copies them
 * there rather than linking them, because Windows will not let a test
 * create a symlink without privileges it does not have.
 */
function writePackage(
  store: string,
  name: string,
  version: string,
  dependencies: Array<{ name: string; version: string }> = [],
) {
  const entry = path.join(
    store,
    "node_modules",
    ".pnpm",
    `${name.replace("/", "+")}@${version}`,
    "node_modules",
  );
  const dir = path.join(entry, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({
      name,
      version,
      dependencies: Object.fromEntries(
        dependencies.map((dependency) => [dependency.name, dependency.version]),
      ),
    }),
  );
  fs.writeFileSync(path.join(dir, "index.js"), `module.exports = "${name}";\n`);

  for (const dependency of dependencies) {
    const source = path.join(
      store,
      "node_modules",
      ".pnpm",
      `${dependency.name.replace("/", "+")}@${dependency.version}`,
      "node_modules",
      dependency.name,
    );
    fs.cpSync(source, path.join(entry, dependency.name), {
      recursive: true,
    });
  }

  return dir;
}

describe("assembleNodeModules", () => {
  it("hoists a package and the dependencies it pulls in", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "hive-stage-"));
    const store = path.join(root, "store");
    const app = path.join(root, "app");

    writePackage(store, "helper", "1.0.0");
    const appDir = writePackage(store, "app-dep", "1.0.0", [
      { name: "helper", version: "1.0.0" },
    ]);

    const tree = path.join(app, "node_modules");
    assembleNodeModules([["app-dep", appDir]], tree);

    expect(fs.existsSync(path.join(tree, "app-dep", "package.json"))).toBe(
      true,
    );
    expect(fs.existsSync(path.join(tree, "helper", "package.json"))).toBe(true);
  });

  it("nests a second version under the package that needs it", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "hive-stage-"));
    const store = path.join(root, "store");
    const app = path.join(root, "app");

    writePackage(store, "shared", "1.0.0");
    writePackage(store, "shared", "2.0.0");
    const oldDir = writePackage(store, "shared", "1.0.0");
    const wantsNew = writePackage(store, "wants-new", "1.0.0", [
      { name: "shared", version: "2.0.0" },
    ]);

    const tree = path.join(app, "node_modules");
    assembleNodeModules(
      [
        ["shared", oldDir],
        ["wants-new", wantsNew],
      ],
      tree,
    );

    // The first version seen keeps the top slot...
    expect(
      JSON.parse(
        fs.readFileSync(path.join(tree, "shared", "package.json"), "utf8"),
      ).version,
    ).toBe("1.0.0");
    // ...and the package that needs the other one gets it underneath.
    expect(
      JSON.parse(
        fs.readFileSync(
          path.join(
            tree,
            "wants-new",
            "node_modules",
            "shared",
            "package.json",
          ),
          "utf8",
        ),
      ).version,
    ).toBe("2.0.0");
  });
});

describe("stageApp", () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "hive-app-"));
  const stageDir = path.join(workDir, "staged");

  // The built outputs the staging script copies. They are fixtures here:
  // the test is about the tree the installer gets, and a test that needs
  // a build is a test that fails on a machine that has not built yet.
  const clientDist = path.join(workDir, "client-dist");
  const electronDist = path.join(workDir, "electron-dist");
  const icons = path.join(workDir, "icons");
  const serverDist = path.join(workDir, "server-dist");
  fs.mkdirSync(clientDist, { recursive: true });
  fs.mkdirSync(electronDist, { recursive: true });
  fs.mkdirSync(icons, { recursive: true });
  fs.mkdirSync(path.join(serverDist, "scripts"), { recursive: true });
  fs.writeFileSync(path.join(clientDist, "index.html"), "<html></html>");
  fs.writeFileSync(path.join(electronDist, "main.js"), "// main");
  fs.writeFileSync(path.join(icons, "icon.ico"), "");
  fs.writeFileSync(path.join(serverDist, "start.js"), "// start");
  fs.writeFileSync(
    path.join(serverDist, "scripts", "mcpServer.js"),
    "// needs a dependency the app does not carry",
  );
  fs.writeFileSync(path.join(serverDist, "start.js.map"), "{}");

  afterAll(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  it("carries the server and everything it needs", () => {
    stageApp({
      stageDir,
      version: "9.9.9",
      clientDist,
      clientElectronDist: electronDist,
      clientIcons: icons,
      serverDist,
    });

    // The app itself.
    expect(fs.existsSync(path.join(stageDir, "dist", "index.html"))).toBe(true);
    expect(
      fs.existsSync(path.join(stageDir, "electron", "dist", "main.js")),
    ).toBe(true);

    // The server, without the script that needs a dependency the app does
    // not carry, and without the files an install has no use for.
    expect(fs.existsSync(path.join(stageDir, "server", "start.js"))).toBe(true);
    expect(
      fs.existsSync(path.join(stageDir, "server", "scripts", "mcpServer.js")),
    ).toBe(false);
    expect(fs.existsSync(path.join(stageDir, "server", "start.js.map"))).toBe(
      false,
    );

    // The server's own dependencies.
    expect(fs.existsSync(path.join(stageDir, "node_modules", "express"))).toBe(
      true,
    );
    expect(
      fs.existsSync(path.join(stageDir, "node_modules", "better-sqlite3")),
    ).toBe(true);

    // The updater's dependencies, which electron-builder would not
    // collect on its own from a pnpm tree.
    expect(
      fs.existsSync(
        path.join(stageDir, "node_modules", "electron-updater", "package.json"),
      ),
    ).toBe(true);
    expect(
      fs.existsSync(
        path.join(stageDir, "node_modules", "builder-util-runtime"),
      ),
    ).toBe(true);
    expect(
      fs.existsSync(
        path.join(stageDir, "node_modules", "semver", "package.json"),
      ),
    ).toBe(true);

    // The manifest electron-builder reads names the same tree.
    const pkg = JSON.parse(
      fs.readFileSync(path.join(stageDir, "package.json"), "utf8"),
    );
    expect(pkg.version).toBe("9.9.9");
    expect(Object.keys(pkg.dependencies)).toContain("express");
    expect(Object.keys(pkg.dependencies)).toContain("electron-updater");
    expect(pkg.build.files).toContain("server/**/*");
  }, 120_000);

  it("treats an empty HIVE_APP_VERSION as unset, never stamps ''", () => {
    const prev = process.env.HIVE_APP_VERSION;
    process.env.HIVE_APP_VERSION = "";
    try {
      stageApp({
        stageDir,
        clientDist,
        clientElectronDist: electronDist,
        clientIcons: icons,
        serverDist,
      });
      const pkg = JSON.parse(
        fs.readFileSync(path.join(stageDir, "package.json"), "utf8"),
      );
      expect(pkg.version).toBeTruthy();
      expect(pkg.version).not.toBe("");
    } finally {
      if (prev === undefined) delete process.env.HIVE_APP_VERSION;
      else process.env.HIVE_APP_VERSION = prev;
    }
  }, 120_000);
});
