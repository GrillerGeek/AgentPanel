/** True on macOS, where Cmd takes the place of Ctrl for app shortcuts. */
export const IS_MAC =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** True on Windows, where paths are written with backslashes. */
export const IS_WINDOWS = typeof navigator !== "undefined" && /^Win/.test(navigator.platform);
