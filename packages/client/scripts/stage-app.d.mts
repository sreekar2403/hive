export interface StageAppOptions {
  /** Where to build the staged app. */
  stageDir?: string;
  /** The version to stamp on it. */
  version?: string;
}

/** Builds the directory electron-builder packs, and returns it. */
export declare function stageApp(options?: StageAppOptions): string;

/** Assembles a flat node_modules out of pnpm's store. */
export declare function assembleNodeModules(
  roots: Array<[string, string]>,
  nodeModulesDir: string,
): Map<string, string>;
