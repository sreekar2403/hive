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
  const stageDir = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "hive-app-")),
    "staged",
  );

  afterAll(() => {
    fs.rmSync(path.dirname(stageDir), { recursive: true, force: true });
  });

  it("carries the server and everything it needs", () => {
    stageApp({ stageDir, version: "9.9.9" });

    // The server itself.
    expect(fs.existsSync(path.join(stageDir, "server", "start.js"))).toBe(true);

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
});
