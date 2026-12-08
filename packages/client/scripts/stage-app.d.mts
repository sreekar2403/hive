export interface StageAppOptions {
  /** Where to build the staged app. */
  stageDir?: string;
  /** The version to stamp on it. */
  version?: string;
  /** The client's package directory: its manifest and its dependencies. */
  clientDir?: string;
  /** The server's package directory: its manifest and its dependencies. */
  serverDir?: string;
  /** The built client to copy in. */
  clientDist?: string;
  /** The compiled desktop shell to copy in. */
  clientElectronDist?: string;
  /** The icons to copy in. */
  clientIcons?: string;
  /** The compiled server to copy in. */
  serverDist?: string;
}

/** Builds the directory electron-builder packs, and returns it. */
export declare function stageApp(options?: StageAppOptions): string;

/** Assembles a flat node_modules out of pnpm's store. */
export declare function assembleNodeModules(
  roots: Array<[string, string]>,
  nodeModulesDir: string,
): Map<string, string>;
