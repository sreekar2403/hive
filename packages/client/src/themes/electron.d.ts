export {};

declare global {
  interface Window {
    /** Present only inside the Electron shell; absent in a plain browser tab. */
    electronAPI?: {
      platform: string;
      /** Where the Hive server is; resolved at runtime, not at build time. */
      apiBase?: string;
      /** True in the installed app, false in a checkout run. */
      isInstalledApp?: boolean;
      /** Called when an update has been downloaded and is waiting. */
      onUpdateReady?: (callback: (update: unknown) => void) => void;
      /** Restarts the app and installs the downloaded update. */
      installUpdate?: () => void;
      send: (channel: string, data: unknown) => void;
      on: (channel: string, callback: (...args: unknown[]) => void) => void;
    };
  }
}
