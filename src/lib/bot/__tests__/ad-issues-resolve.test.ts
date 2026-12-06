import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import { extractAdIssues } from '../ad-issues';

const ts = '2026-12-04 10:00:00,000';
const line = (id: number) => `${ts} [FEHLER]  -> FEHLER: Kostenlose Verlängerungsoption für Anzeigen-ID ${id} konnte nicht bestätigt werden`;

let root: string;

function writeAd(workspace: string, rel: string, fields: Record<string, unknown>): void {
  const file = path.join(workspace, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, yaml.dump({ category: '161/173', ...fields }));
}

beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-issues-')); });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

// The default resolver scans the run's workspace: single user (workspace is the bot dir) and multi user (a folder below it).
const layouts: [string, () => string][] = [
  ['single user', () => root],
  ['multi user', () => path.join(root, 'users', 'owner')],
];

describe.each(layouts)('default id lookup, %s', (_name, workspaceOf) => {
  it('names title and file of the ad with that id', () => {
    const workspace = workspaceOf();
    writeAd(workspace, 'ads/ad_sofa/ad_sofa.yaml', { title: 'Sofa', id: 2 });
    expect(extractAdIssues(line(2), { workspace, catalog: null })).toEqual([
      expect.objectContaining({ title: 'Sofa', file: 'ads/ad_sofa/ad_sofa.yaml', area: 'action' }),
    ]);
  });

  it('prefers the copy in ads/ over a downloaded one', () => {
    const workspace = workspaceOf();
    writeAd(workspace, 'downloaded-ads/ad_2/ad_2.yaml', { title: 'Sofa (Download)', id: 2 });
    writeAd(workspace, 'ads/ad_sofa/ad_sofa.yaml', { title: 'Sofa', id: 2 });
    expect(extractAdIssues(line(2), { workspace, catalog: null })[0]).toMatchObject({ file: 'ads/ad_sofa/ad_sofa.yaml', title: 'Sofa' });
  });

  it('links no file a log line points outside the workspace', () => {
    const workspace = workspaceOf();
    fs.mkdirSync(workspace, { recursive: true });
    const out = `${ts} [FEHLER]  -> FEHLER: Anzeige [../../../outside.yaml] konnte nicht gespeichert werden: x`;
    expect(extractAdIssues(out, { workspace, catalog: null })[0].file).toBeUndefined();
  });
});

// In the multi-user layout a workspace sits below the bot dir next to the other users'; only the run's own files are read.
describe('default id lookup, multi user isolation', () => {
  it('never links an ad of another user', () => {
    const workspace = path.join(root, 'users', 'owner');
    writeAd(path.join(root, 'users', 'other'), 'ads/ad_secret/ad_secret.yaml', { title: 'Geheim', id: 5 });
    fs.mkdirSync(workspace, { recursive: true });
    const issues = extractAdIssues(line(5), { workspace, catalog: null });
    expect(issues).toEqual([expect.objectContaining({ title: 'Anzeige 5', area: 'action' })]);
    expect(issues[0].file).toBeUndefined();
  });
});

describe('default id lookup, bot-dir workspace', () => {
  it('never maps an id to a file below users/', () => {
    writeAd(root, 'users/other/ads/ad_secret/ad_secret.yaml', { title: 'Geheim', id: 5 });
    const issues = extractAdIssues(line(5), { workspace: root, catalog: null });
    expect(issues).toEqual([expect.objectContaining({ title: 'Anzeige 5' })]);
    expect(issues[0].file).toBeUndefined();
  });
});
