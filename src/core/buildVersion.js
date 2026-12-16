// src/core/buildVersion.js
// Embeds a build id at bundle time and compares it to version.json after deploy.

/** @type {string} */
export const EMBEDDED_BUILD_ID =
    typeof __ALGOLOC_BUILD_ID__ !== 'undefined' ? String(__ALGOLOC_BUILD_ID__) : 'dev';

const RELOAD_FLAG = 'algoloc_build_reload';

/**
 * Fetches ./version.json with no-store. Reloads once when the server build differs.
 * @returns {Promise<void>}
 */
export async function checkDeployedBuildVersion() {
    if (typeof window === 'undefined' || typeof fetch !== 'function') return;

    // Dev server has no stamped version — skip.
    if (EMBEDDED_BUILD_ID === 'dev') return;

    // Offline file:// opens have no server to check against — skip to avoid a console error.
    if (window.location?.protocol === 'file:') return;

    try {
        const response = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
        if (!response.ok) return;
        const data = await response.json();
        const remoteId = String(data?.buildId || '').trim();
        if (!remoteId || remoteId === EMBEDDED_BUILD_ID) {
            try {
                sessionStorage.removeItem(RELOAD_FLAG);
            } catch {
                /* ignore */
            }
            return;
        }

        // Avoid an infinite reload loop if CDN still serves a stale index.html.
        let alreadyReloaded = false;
        try {
            alreadyReloaded = sessionStorage.getItem(RELOAD_FLAG) === remoteId;
        } catch {
            alreadyReloaded = false;
        }
        if (alreadyReloaded) return;

        try {
            sessionStorage.setItem(RELOAD_FLAG, remoteId);
        } catch {
            /* ignore */
        }
        window.location.reload();
    } catch {
        /* Offline or blocked — keep running the current bundle. */
    }
}
