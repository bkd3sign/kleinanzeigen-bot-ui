import { type CdpClient, createCdpClient, cdpHttpGet, openTargetSocket, sleep } from '@/lib/browser/cdp';
import { detectLoginState } from '@/lib/browser/login';
import { cookieHeader, kleinanzeigenCookies } from '@/lib/browser/cookies';
import { fetchUserId, isAccessTokenExpired } from '@/lib/messaging/gateway';
import { fetchUserIdInBrowser } from '@/lib/messaging/browser-fetch';
import { writeSessionFile } from '@/lib/ka/management-api';
export const MAX_WAIT_MS = 360_000;
const POLL_INTERVAL_MS = 1_500;
const MAX_ITERATIONS = Math.ceil(MAX_WAIT_MS / POLL_INTERVAL_MS);

async function connectToPage(cdpPort: number): Promise<{ client: CdpClient; close: () => void } | null> {
  try {
    const targets = await cdpHttpGet<Array<{ type: string; webSocketDebuggerUrl?: string; id: string }>>(
      cdpPort, '/json',
    );
    const page = targets.find(t => t.type === 'page');
    if (!page) return null;
    const ws = await openTargetSocket(cdpPort, page);
    return { client: createCdpClient(ws), close: () => ws.close() };
  } catch {
    return null;
  }
}

export async function hookCookiesAfterLogin(cdpPort: number, workspace: string): Promise<void> {
  let iterations = 0;

  while (iterations < MAX_ITERATIONS) {
    iterations++;
    try {
      const connection = await connectToPage(cdpPort);
      if (!connection) { await sleep(POLL_INTERVAL_MS); continue; }
      const { client, close } = connection;
      try {
        const state = await detectLoginState(client);
        if (state === 'logged_in') {
          const cookieResponse = await client.send('Network.getAllCookies');
          close();
          const jar = kleinanzeigenCookies(cookieResponse.result?.cookies ?? []);
          const cookies = cookieHeader(jar);
          // No valid auth yet (incognito start or login not completed) — keep polling
          if (isAccessTokenExpired(cookies)) { await sleep(POLL_INTERVAL_MS); continue; }
          const userId = (await fetchUserIdInBrowser(cdpPort, { navigate: false })) ?? (await fetchUserId(cookies));
          if (!userId) { await sleep(POLL_INTERVAL_MS); continue; }
          writeSessionFile(workspace, cookies, userId, jar);
          return;
        }
        close();
      } catch {
        close();
      }
    } catch { /* browser not ready yet */ }
    await sleep(POLL_INTERVAL_MS);
  }
}
