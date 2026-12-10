
const SAFE_EXTERNAL_PROTOCOLS = new Set(["https:", "http:"]);

/**
 * Returns a normalized external URL when the value is a usable HTTP(S)
 * address, or null for anything else.
 *
 * Feed data and stored profile values are treated as untrusted: dangerous
 * schemes such as `javascript:` or `data:` must never reach an anchor href.
 */
export function getSafeExternalUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;

  const candidate = value.trim();

  if (!candidate) return null;

  let url: URL;

  try {
    url = new URL(candidate);
  } catch {
    return null;
  }

  if (!SAFE_EXTERNAL_PROTOCOLS.has(url.protocol)) return null;
  if (!url.hostname) return null;
  if (url.username || url.password) return null;

  return url.href;
}
