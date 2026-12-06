import { ApiError } from '@/lib/security/validation';

const RELEASE_URL = 'https://api.github.com/repos/bkd3sign/kleinanzeigen-bot-ui/releases/latest';

/** Latest published GUI release. Throws ApiError 502 when the release host does not answer with a release. */
export async function fetchLatestGuiRelease(): Promise<{ latestVersion: string; releaseUrl: string }> {
  const response = await fetch(RELEASE_URL, {
    headers: {
      Accept: 'application/vnd.github.v3+json',
      'User-Agent': 'kleinanzeigen-bot-ui',
    },
    next: { revalidate: 300 },
  });
  if (!response.ok) throw new ApiError(502, 'GitHub API nicht erreichbar');
  const data = (await response.json()) as { tag_name: string; html_url: string };
  return { latestVersion: data.tag_name.replace(/^v/, ''), releaseUrl: data.html_url };
}
