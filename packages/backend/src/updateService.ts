import { APP_VERSION, compareVersions, type ReleaseAsset, type UpdateCheckResult } from '@cardium/shared';
import { remoteFetch } from './http.js';

export interface UpdateCheckOptions {
  repo: string;
  apiBase?: string;
  proxyUrl?: string;
  timeoutMs?: number;
}

interface GitHubRelease {
  tag_name?: string;
  name?: string | null;
  body?: string | null;
  html_url?: string;
  published_at?: string | null;
  draft?: boolean;
  prerelease?: boolean;
  assets?: { name?: string; browser_download_url?: string; size?: number }[];
}

/** Checks the latest published GitHub release of the configured repository. */
export async function checkForUpdates(options: UpdateCheckOptions): Promise<UpdateCheckResult> {
  const apiBase = (options.apiBase ?? 'https://api.github.com').replace(/\/+$/, '');
  const result: UpdateCheckResult = {
    repo: options.repo,
    current_version: APP_VERSION,
    latest_version: null,
    has_update: false,
    release_name: null,
    release_notes: null,
    release_url: `https://github.com/${options.repo}/releases`,
    published_at: null,
    assets: [],
    error: null,
  };

  try {
    const res = await remoteFetch(`${apiBase}/repos/${options.repo}/releases/latest`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `cardium-address-book/${APP_VERSION}`,
      },
      proxyUrl: options.proxyUrl,
      timeoutMs: options.timeoutMs ?? 30_000,
    });

    if (res.status === 404) {
      result.error = 'no-releases';
      return result;
    }
    if (!res.ok) {
      result.error = `GitHub API responded with HTTP ${res.status}.`;
      return result;
    }

    const release = (await res.json()) as GitHubRelease;
    const latest = (release.tag_name ?? '').replace(/^v/i, '');
    if (!latest) {
      result.error = 'no-releases';
      return result;
    }

    const assets: ReleaseAsset[] = (release.assets ?? [])
      .filter((asset) => asset.name && asset.browser_download_url)
      .map((asset) => ({
        name: asset.name!,
        download_url: asset.browser_download_url!,
        size: asset.size ?? 0,
      }));

    result.latest_version = latest;
    result.has_update = compareVersions(latest, APP_VERSION) > 0;
    result.release_name = release.name ?? null;
    result.release_notes = release.body ?? null;
    result.release_url = release.html_url ?? result.release_url;
    result.published_at = release.published_at ?? null;
    result.assets = assets;
    return result;
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
    return result;
  }
}
