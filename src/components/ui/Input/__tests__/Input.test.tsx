import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Input } from '../Input';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

const show = (node: React.ReactNode) => act(async () => { root.render(node); });
const input = () => host.querySelector('input') as HTMLInputElement;
const reveal = () => host.querySelector('button') as HTMLButtonElement;

describe('Input password reveal', () => {
  it('shows the password with the eye button and hides it again', async () => {
    await show(<Input type="password" label="Passwort" />);
    expect(input().type).toBe('password');
    expect(reveal().getAttribute('aria-label')).toBe('Passwort anzeigen');

    await act(async () => { reveal().click(); });
    expect(input().type).toBe('text');
    expect(reveal().getAttribute('aria-label')).toBe('Passwort verbergen');

    await act(async () => { reveal().click(); });
    expect(input().type).toBe('password');
  });

  it('adds no button to other field types', async () => {
    await show(<Input type="text" label="Name" />);
    expect(host.querySelector('button')).toBeNull();
    await show(<Input type="email" label="E-Mail" />);
    expect(host.querySelector('button')).toBeNull();
  });

  it('keeps the button disabled with the field and resets the reveal on remount', async () => {
    await show(<Input type="password" label="Passwort" disabled />);
    expect(reveal().disabled).toBe(true);
    await show(<Input type="password" label="Passwort" />);
    expect(reveal().disabled).toBe(false);
    expect(input().type).toBe('password');
  });

  it('hides the password again when its form is submitted', async () => {
    await show(<form onSubmit={(e) => e.preventDefault()}><Input type="password" label="Passwort" /></form>);
    await act(async () => { reveal().click(); });
    expect(input().type).toBe('text');
    await act(async () => { host.querySelector('form')!.requestSubmit(); });
    expect(input().type).toBe('password');
  });
});
