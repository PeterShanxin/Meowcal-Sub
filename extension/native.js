// The program on this computer that the extension talks to.
export const HOST = "dev.shanxin.meowcal_sub";

/** Tells a program that is not installed from one that stopped. `reason` is the browser's text. */
export const errorCode = (reason = "") =>
  /not found|forbidden/.test(reason) ? "host-missing" : "engine-stopped";
