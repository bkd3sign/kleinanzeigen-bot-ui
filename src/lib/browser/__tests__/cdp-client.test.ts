import { describe, it, expect, afterEach } from 'vitest';
import WebSocket, { WebSocketServer } from 'ws';
import type { AddressInfo } from 'net';
import { createCdpClient, findFreePort } from '../cdp';

const servers: WebSocketServer[] = [];

async function connect(onMessage?: (ws: WebSocket, id: number) => void): Promise<{ client: WebSocket; server: WebSocketServer }> {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  servers.push(server);
  await new Promise<void>((resolve) => server.on('listening', () => resolve()));
  server.on('connection', (ws) => {
    ws.on('message', (data) => onMessage?.(ws, (JSON.parse(data.toString()) as { id: number }).id));
  });
  const client = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}`);
  await new Promise<void>((resolve, reject) => { client.on('open', () => resolve()); client.on('error', reject); });
  return { client, server };
}

afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

describe('createCdpClient', () => {
  it('resolves a request with its response', async () => {
    const { client } = await connect((ws, id) => ws.send(JSON.stringify({ id, result: { result: { value: 42 } } })));
    await expect(createCdpClient(client).evaluate('1+1')).resolves.toBe(42);
  });

  it('rejects pending requests at once when the browser closes the socket, not after the 15 s timeout', async () => {
    const { client } = await connect((ws) => ws.terminate());
    const started = Date.now();
    await expect(createCdpClient(client).send('Page.enable')).rejects.toThrow(/CDP|Browser|Verbindung/);
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('fails fast on a socket that is already closed', async () => {
    const { client } = await connect();
    const cdp = createCdpClient(client);
    client.terminate();
    await new Promise((resolve) => client.on('close', resolve));
    await expect(cdp.send('Page.enable')).rejects.toThrow(/Verbindung|geschlossen/);
  });
});

describe('findFreePort', () => {
  it('returns a loopback port nobody listens on', async () => {
    const port = await findFreePort();
    expect(port).toBeGreaterThan(1024);
    const server = new WebSocketServer({ port, host: '127.0.0.1' });
    servers.push(server);
    await new Promise<void>((resolve) => server.on('listening', () => resolve()));
  });
});
