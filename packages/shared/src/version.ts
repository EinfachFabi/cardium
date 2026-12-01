/** Current application version. Keep in sync with the package.json versions when releasing. */
export const APP_VERSION = '0.3.0';

/** GitHub repository ("owner/name") used for update checks. Can be overridden via CARDIUM_UPDATE_REPO. */
export const DEFAULT_UPDATE_REPO = 'EinfachFabi/cardium';

/**
 * Compares two semantic version strings (e.g. "v1.2.0" vs "1.10.3").
 * Returns 1 if a > b, -1 if a < b and 0 if both are equal.
 */
export function compareVersions(a: string, b: string): number {
  const parse = (value: string) =>
    value
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((part) => Number.parseInt(part, 10) || 0);

  const pa = parse(a);
  const pb = parse(b);
  const length = Math.max(pa.length, pb.length);
  for (let i = 0; i < length; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}
