import { z } from 'zod';

const RELEASES_API = 'https://api.github.com/repos/Second-Hand-Friends/kleinanzeigen-bot/releases/tags';

/** Fetch the release payload behind a rolling channel tag; throws on a non-OK response. */
export async function fetchRelease(channel: string, timeoutMs: number): Promise<unknown> {
  const response = await fetch(`${RELEASES_API}/${channel}`, {
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`GitHub-API antwortet mit HTTP ${response.status} für ${channel}`);
  return response.json();
}

// Asset downloads must come from the same repo's API, never from a URL a payload points elsewhere.
const ASSET_URL_PREFIX = 'https://api.github.com/repos/Second-Hand-Friends/kleinanzeigen-bot/releases/assets/';

// Lenient per asset: an unrelated asset with odd fields must not hide the one we need.
const GitHubRelease = z.object({
  assets: z.array(z.object({
    name: z.string(),
    url: z.string(),
    size: z.number().nullish(),
    digest: z.string().nullish(),
  })),
});

export interface ReleaseAsset {
  /** Release API asset URL; download with `Accept: application/octet-stream`. */
  url: string;
  /** Asset size in bytes, as reported by the release API. */
  size: number;
  /** Lowercase hex SHA256 the release API reports for the asset. */
  sha256: string;
}

/**
 * Pick one asset from a release payload (`GET /releases/tags/<tag>`). Throws when the asset or its `sha256:` digest
 * is missing, so callers never install a binary they cannot verify.
 */
export function findReleaseAsset(release: unknown, name: string): ReleaseAsset {
  const parsed = GitHubRelease.safeParse(release);
  const asset = parsed.success ? parsed.data.assets.find((a) => a.name === name) : undefined;
  if (!asset) {
    throw new Error(`Datei ${name} fehlt im Release`);
  }
  if (!asset.url.startsWith(ASSET_URL_PREFIX)) {
    throw new Error(`Unerwartete Download-Adresse für ${name}`);
  }
  if (typeof asset.size !== 'number' || !Number.isInteger(asset.size) || asset.size <= 0) {
    throw new Error(`Keine Dateigröße für ${name} im Release`);
  }
  const match = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest ?? '');
  if (!match) {
    throw new Error(`Keine SHA256-Prüfsumme für ${name} im Release`);
  }
  return { url: asset.url, size: asset.size, sha256: match[1].toLowerCase() };
}

const ReleaseMeta = z.object({
  target_commitish: z.string().nullish(),
  published_at: z.string().nullish(),
});

/** Build behind a rolling tag (latest/preview): short commit and publish date, null when unknown. */
export function releaseBuildInfo(release: unknown): { commit: string | null; publishedAt: string | null } {
  const parsed = ReleaseMeta.safeParse(release);
  if (!parsed.success) return { commit: null, publishedAt: null };
  const sha = parsed.data.target_commitish ?? '';
  return {
    commit: /^[0-9a-f]{40}$/i.test(sha) ? sha.slice(0, 7).toLowerCase() : null,
    publishedAt: parsed.data.published_at ?? null,
  };
}

/** Release asset name of the bot binary for this platform (Node's process.platform / process.arch). */
export function botAssetName(platform: string = process.platform, arch: string = process.arch): string {
  if (platform !== 'linux' && platform !== 'darwin') {
    throw new Error(`Unsupported platform: ${platform}/${arch}`);
  }
  return `kleinanzeigen-bot-${platform}-${arch === 'arm64' ? 'arm64' : 'amd64'}`;
}
