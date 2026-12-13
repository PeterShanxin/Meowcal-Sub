// Where the mainland-friendly download mirror lives. Kept apart from
// release-mirror.mjs so the product site can link to the mirror without
// loading the release tooling.

/** Public base of the mirror. The app's updater reads `${this}/latest.json`. */
export const MIRROR_BASE_URL = "https://dl.shanxin.dev/meowcal-sub";
/** The bucket prefix that the mirror's custom domain serves as MIRROR_BASE_URL. */
export const MIRROR_KEY_PREFIX = "meowcal-sub";
