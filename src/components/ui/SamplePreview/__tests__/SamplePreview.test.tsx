import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Panel } from '../../Panel/Panel';
import { SamplePreview } from '../SamplePreview';
import { SampleLink } from '../SampleLink';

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

const body = <><button type="button">Löschen</button><a href="/ads">Anzeige</a><p>Probewert 42</p></>;
const render = (node: React.ReactNode) => act(async () => { root.render(node); });
/** Elements of the body a user could reach: not inside an inert or aria-hidden ancestor. */
const reachable = () => [...host.querySelectorAll('button, a[href], input, [tabindex]')].filter((el) => !el.closest('[inert], [aria-hidden="true"]'));

describe('SamplePreview', () => {
  it('hides the body from assistive tech and from the keyboard, and keeps every control out of reach', async () => {
    await render(<div><SamplePreview standalone title="Noch leer" message="Kommt mit dem ersten Abgleich.">{body}</SamplePreview></div>);
    const sample = host.querySelector('[aria-hidden="true"]');
    expect(sample?.hasAttribute('inert')).toBe(true);
    expect(sample?.textContent).toContain('Probewert 42');
    expect(reachable()).toHaveLength(0);
  });

  it('shows the label, the title and the message outside the hidden body', async () => {
    await render(<SamplePreview standalone title="Noch leer" message="Kommt mit dem ersten Abgleich.">{body}</SamplePreview>);
    const message = [...host.querySelectorAll('*')].find((el) => el.textContent?.startsWith('Beispiel') && !el.closest('[aria-hidden="true"]'));
    expect(message?.textContent).toBe('BeispielNoch leerKommt mit dem ersten Abgleich.');
  });

  it('shows a spinner and no message or label while the data loads, and keeps the body in the layout', async () => {
    await render(<SamplePreview standalone state="loading" title="Noch leer" message="Kommt mit dem ersten Abgleich.">{body}</SamplePreview>);
    expect(host.textContent).not.toContain('Beispiel');
    expect(host.textContent).not.toContain('Kommt mit dem ersten Abgleich.');
    expect(host.querySelector('[role="status"]')).not.toBeNull();
    // Hidden, not removed: the card keeps the height the real body will have
    expect(host.querySelector('[aria-hidden="true"]')?.className).toMatch(/hidden/);
    expect(host.querySelector('[aria-hidden="true"]')?.textContent).toContain('Probewert 42');
  });

  it('marks a failed read: the sample stays, the title takes the warning tone and a mark', async () => {
    await render(<SamplePreview standalone failed title="Nicht abrufbar" message="Gerade nicht lesbar">{body}</SamplePreview>);
    const title = [...host.querySelectorAll('strong')].find((el) => el.textContent === 'Nicht abrufbar');
    expect(title?.className).toMatch(/failed/);
    expect(title?.querySelector('svg')).not.toBeNull();
    expect(host.querySelector('[aria-hidden="true"][inert]')?.className).not.toMatch(/hidden/);
    // An empty card's title has neither
    await render(<SamplePreview standalone title="Noch leer" message="x">{body}</SamplePreview>);
    const plain = [...host.querySelectorAll('strong')].find((el) => el.textContent === 'Noch leer');
    expect(plain?.className).not.toMatch(/failed/);
    expect(plain?.querySelector('svg')).toBeNull();
  });

  it('draws links of the sample without an href, and real links with one', async () => {
    await render(<><SamplePreview standalone message="x"><SampleLink href="/ads/edit?file=a" className="row" aria-label="Zeile">Anzeige</SampleLink></SamplePreview><SampleLink href="/ads">Alle</SampleLink></>);
    const inside = host.querySelector('[aria-hidden="true"] a');
    expect(inside?.getAttribute('href')).toBeNull();
    expect(inside?.className).toBe('row');
    expect(inside?.getAttribute('aria-label')).toBe('Zeile');
    expect(host.querySelector('a[href="/ads"]')).not.toBeNull();
  });
});

describe('Panel with a sample', () => {
  const card = (sample?: { title?: string; message: string; state?: 'sample' | 'loading' }) => (
    <Panel title="Status" desc="Verteilung" aside={<button type="button">Umschalten</button>} footer={<span>Fußzeile</span>} sample={sample}>
      <p>Ring</p>
    </Panel>
  );

  it('keeps the title row live and puts body and footer into the inert sample', async () => {
    await render(card({ message: 'Noch keine Anzeigen.' }));
    const sample = host.querySelector('[aria-hidden="true"][inert]');
    expect(sample?.textContent).toBe('RingFußzeile');
    expect(host.querySelector('header')?.closest('[inert]')).toBeNull();
    expect(reachable().map((el) => el.textContent)).toEqual(['Umschalten']);
    expect(host.textContent).toContain('Noch keine Anzeigen.');
  });

  it('draws no sample without the prop', async () => {
    await render(card());
    expect(host.querySelector('[inert]')).toBeNull();
    expect(host.textContent).not.toContain('Beispiel');
  });

  it('fades the content in when it replaces a loading card, and not otherwise', async () => {
    await render(card());
    expect(host.querySelector('[class*="reveal"]')).toBeNull();
    await render(card({ message: 'x', state: 'loading' }));
    expect(host.textContent).not.toContain('Beispiel');
    await render(card());
    expect(host.querySelector('[class*="reveal"]')).not.toBeNull();
  });
});
