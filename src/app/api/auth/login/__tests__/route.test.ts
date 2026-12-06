import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import yaml from 'js-yaml';
import bcrypt from 'bcryptjs';
import { NextRequest } from 'next/server';

let tmpDir: string;
let compare: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'login-test-'));
  process.env.BOT_DIR = tmpDir;
  compare = vi.spyOn(bcrypt, 'compare');
  vi.resetModules();
});

afterEach(() => {
  compare.mockRestore();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

function writeUsers(emails: string[]) {
  const users = emails.map((email) => ({
    id: email.split('@')[0], email, role: 'user', display_name: email,
    password_hash: bcrypt.hashSync('right-password', 4),
  }));
  fs.writeFileSync(path.join(tmpDir, 'users.yaml'), yaml.dump({ jwt_secret: 'login-secret', invites: [], users }));
}

async function login(email: string, password: string, ip = '203.0.113.9') {
  const { POST } = await import('../route');
  return POST(new NextRequest('http://localhost/api/auth/login', {
    method: 'POST',
    headers: { 'x-forwarded-for': ip, 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  }));
}

describe('POST /api/auth/login — constant work for unknown accounts', () => {
  it('single-user: still runs a bcrypt comparison for an unknown e-mail, with a real hash', async () => {
    writeUsers(['owner@example.test']);
    const res = await login('nobody@example.test', 'whatever-123');
    expect(res.status).toBe(401);
    expect(compare).toHaveBeenCalledTimes(1);
    expect(String(compare.mock.calls[0][1])).toMatch(/^\$2[aby]\$\d\d\$/);
  });

  it('multi-user: unknown and wrong-password answers are identical', async () => {
    writeUsers(['a@example.test', 'b@example.test']);
    const unknown = await login('nobody@example.test', 'whatever-123');
    const wrong = await login('a@example.test', 'wrong-password');
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(await unknown.json()).toEqual(await wrong.json());
    expect(compare).toHaveBeenCalledTimes(2);
  });
  it('a correct password still signs in', async () => {
    writeUsers(['a@example.test', 'b@example.test']);
    const res = await login('b@example.test', 'right-password');
    expect(res.status).toBe(200);
    expect((await res.json()).user.email).toBe('b@example.test');
  });
});

describe('POST /api/auth/login — mixed-case stored email', () => {
  it('logs in with the stored spelling', async () => {
    fs.writeFileSync(path.join(tmpDir, 'users.yaml'), yaml.dump({
      jwt_secret: 'login-secret', invites: [],
      users: [{
        id: 'max.mustermann_example.test', email: 'Max.Mustermann@Example.test', role: 'user', display_name: 'Max',
        password_hash: bcrypt.hashSync('right-password', 4), created_at: new Date().toISOString(),
      }],
    }));
    const res = await login('Max.Mustermann@Example.test', 'right-password');
    expect(res.status).toBe(200);
  });
});

describe('POST /api/auth/login — rate limit key', () => {
  it('cannot be bypassed by rotating the leftmost X-Forwarded-For value', async () => {
    writeUsers(['max@example.test']);
    let last = 0;
    for (let i = 0; i < 11; i++) {
      last = (await login('max@example.test', 'wrong-password', `2.2.2.${i}, 9.9.9.9`)).status;
    }
    expect(last).toBe(429);
  });
});
