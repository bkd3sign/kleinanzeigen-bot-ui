import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { InfoTip } from '../InfoTip';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
beforeEach(async () => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<InfoTip text="Hilfetext" />); });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

const trigger = () => host.querySelector('[role="button"]') as HTMLElement;
const tip = () => document.body.querySelector('.tooltipBubble');

describe('InfoTip accessibility', () => {
  it('is a tabbable button with a short name, the text not yet shown', () => {
    expect(trigger()).not.toBeNull();
    expect(trigger().tabIndex).toBe(0);
    expect(trigger().getAttribute('aria-label')).toBe('Hinweis');
    expect(tip()).toBeNull();
  });

  it('opens on focus as a tooltip that describes the button, and closes on blur', async () => {
    await act(async () => { trigger().focus(); });
    expect(tip()?.textContent).toBe('Hilfetext');
    expect(tip()?.getAttribute('role')).toBe('tooltip');
    expect(trigger().getAttribute('aria-describedby')).toBe(tip()?.id);
    await act(async () => { trigger().blur(); });
    expect(tip()).toBeNull();
    expect(trigger().hasAttribute('aria-describedby')).toBe(false);
  });

  it('closes on Escape', async () => {
    await act(async () => { trigger().focus(); });
    await act(async () => { trigger().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(tip()).toBeNull();
  });

  it('toggles on Enter and Space', async () => {
    await act(async () => { trigger().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(tip()).not.toBeNull();
    await act(async () => { trigger().dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })); });
    expect(tip()).toBeNull();
  });

  it('still toggles on click', async () => {
    await act(async () => { trigger().click(); });
    expect(tip()).not.toBeNull();
    await act(async () => { trigger().click(); });
    expect(tip()).toBeNull();
  });

  it('inside a label stays out of the tab order and out of the field name', async () => {
    await act(async () => { root.render(<><label htmlFor="f">Passwort <InfoTip text="Login-Passwort für kleinanzeigen.de" /></label><input id="f" /></>); });
    const icon = host.querySelector('label > span') as HTMLElement;
    expect(icon.hasAttribute('tabindex')).toBe(false);
    expect(icon.hasAttribute('role')).toBe(false);
    expect(icon.hasAttribute('aria-label')).toBe(false);
    await act(async () => { icon.click(); });
    expect(tip()?.textContent).toBe('Login-Passwort für kleinanzeigen.de');
  });

  it('inside a label without a field it stays a tabbable button, so its text is still reachable', async () => {
    await act(async () => { root.render(<label>Merkmale <InfoTip text="Felder der Kategorie" /></label>); });
    expect(trigger()).not.toBeNull();
    expect(trigger().tabIndex).toBe(0);
    expect(trigger().getAttribute('aria-label')).toBe('Hinweis');
  });

  it('uses a given label as the accessible name', async () => {
    await act(async () => { root.render(<InfoTip text="Hilfetext" label="Hinweis zum Kontingent" />); });
    expect(trigger().getAttribute('aria-label')).toBe('Hinweis zum Kontingent');
  });

  it('a pointer press that focuses the trigger does not open it, the click toggles exactly once', async () => {
    await act(async () => { trigger().dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    await act(async () => { trigger().focus(); });
    expect(tip()).toBeNull();
    await act(async () => { trigger().click(); });
    expect(tip()).not.toBeNull();
  });

  it('keyboard focus opens again after a press on an already focused trigger', async () => {
    await act(async () => { trigger().focus(); });
    expect(tip()).not.toBeNull();
    // Pressing the focused trigger fires no focus event, so nothing resets the pointer flag but the blur
    await act(async () => { trigger().dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    await act(async () => { trigger().click(); });
    expect(tip()).toBeNull();
    await act(async () => { trigger().blur(); });
    await act(async () => { trigger().focus(); });
    expect(tip()?.textContent).toBe('Hilfetext');
  });

  it('inside a wrapping label the text is described on the field and removed on unmount', async () => {
    await act(async () => { root.render(<label>Name <InfoTip text="Anzeigename" /><input id="wrapped" /></label>); });
    const input = host.querySelector('input') as HTMLInputElement;
    const ids = (input.getAttribute('aria-describedby') ?? '').split(' ');
    expect(ids).toHaveLength(1);
    const help = document.getElementById(ids[0])!;
    expect(help.textContent).toBe('Anzeigename');
    expect(help.className).toContain('srOnly');
    expect(host.querySelector('label')?.contains(help)).toBe(false);
    await act(async () => { root.render(<input id="wrapped" />); });
    expect(host.querySelector('input')?.getAttribute('aria-describedby') ?? '').toBe('');
    expect(document.getElementById(ids[0])).toBeNull();
  });

  it('inside a label bound by htmlFor the text is described on that field and keeps existing ids', async () => {
    await act(async () => {
      root.render(<><label htmlFor="bound">Passwort <InfoTip text="Login-Passwort" /></label><input id="bound" aria-describedby="other" /></>);
    });
    const ids = (host.querySelector('input')?.getAttribute('aria-describedby') ?? '').split(' ');
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe('other');
    expect(document.getElementById(ids[1])?.textContent).toBe('Login-Passwort');
    await act(async () => { root.render(<input id="bound" aria-describedby="other" />); });
    expect(host.querySelector('input')?.getAttribute('aria-describedby')).toBe('other');
  });
});
