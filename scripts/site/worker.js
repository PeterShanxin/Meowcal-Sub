// Serves meowcal.shanxin.dev. Every request is a static file from `_site`
// except the installer buttons' `/download/x64` and `/download/arm64`, which
// redirect to the installer of the published release on the source that suits
// the visitor: GitHub release downloads often stall in mainland China, so
// visitors there get the mirror and everyone else gets GitHub. When
// Cloudflare cannot place a visitor, the mirror serves them, since it is
// reachable everywhere.

const DOWNLOAD_PATH = /^\/download\/(x64|arm64)$/;
// `XX` is Cloudflare's "no country" code and `T1` marks Tor.
const MIRROR_COUNTRIES = new Set(["CN", "XX", "T1"]);

/** The installer to send a visitor from `country` (ISO 3166-1, or none). */
export function downloadTarget(targets, architecture, country) {
  const source = !country || MIRROR_COUNTRIES.has(country) ? targets.mirror : targets.github;
  return source[architecture];
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const architecture = DOWNLOAD_PATH.exec(url.pathname)?.[1];
    if (!architecture) return env.ASSETS.fetch(request);
    const targets = await env.ASSETS.fetch(new URL("/downloads.json", url));
    if (!targets.ok) return env.ASSETS.fetch(request);
    const location = downloadTarget(await targets.json(), architecture, request.cf?.country);
    return new Response(null, {
      status: 302,
      headers: { Location: location, "Cache-Control": "no-store" },
    });
  },
};
