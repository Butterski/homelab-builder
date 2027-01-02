declare const __APP_VERSION__: string;

/** Release number from package.json, injected at build time by Vite. */
export const APP_VERSION: string = __APP_VERSION__;

/** Short form shown in the UI: "1.3.0" becomes "1.3", "1.3.1" stays as it is. */
export const shortVersion = (version: string) => version.replace(/^(\d+\.\d+)\.0$/, '$1');

export const APP_VERSION_LABEL = `v${shortVersion(APP_VERSION)}`;
