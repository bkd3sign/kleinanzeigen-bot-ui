import { describe, it, expect } from 'vitest';
import { staleLimitMs, lastBotLineForNotice } from '../stale-limit';

const MIN = 60_000;
const SUCCESS = '2026-12-19 10:00:00,000 [INFO]  -> ERFOLG: Anzeige mit ID 123 veröffentlicht\n';

describe('staleLimitMs', () => {
  it('uses 10 minutes for the default config', () => {
    expect(staleLimitMs({ command: 'publish --ads=new', output: SUCCESS, config: {} })).toBe(10 * MIN);
  });

  it('adds 5 minutes per time-factor step for publish, above the scaled bot wait', () => {
    const config = (multiplier: number) => ({ timeouts: { multiplier } });
    expect(staleLimitMs({ command: 'publish --ads=new', output: SUCCESS, config: config(2) })).toBe(15 * MIN);
    expect(staleLimitMs({ command: 'publish --ads=new', output: SUCCESS, config: config(3) })).toBe(20 * MIN);
    expect(staleLimitMs({ command: 'publish --ads=new', output: SUCCESS, config: config(5) })).toBe(30 * MIN);
  });

  it('uses the configured publishing_result', () => {
    expect(staleLimitMs({ command: 'update --ads=all', output: '', config: { timeouts: { publishing_result: 600, multiplier: 2 } } })).toBe(22 * MIN);
  });

  it('scales every command with the time factor', () => {
    expect(staleLimitMs({ command: 'download --ads=new', output: 'x\n', config: {} })).toBe(10 * MIN);
    expect(staleLimitMs({ command: 'download --ads=new', output: 'x\n', config: { timeouts: { multiplier: 2 } } })).toBe(15 * MIN);
    expect(staleLimitMs({ command: 'download --ads=new', output: 'x\n', config: { timeouts: { multiplier: 5 } } })).toBe(30 * MIN);
  });

  it('never goes below 10 minutes for a factor under 1', () => {
    expect(staleLimitMs({ command: 'download --ads=new', output: 'x\n', config: { timeouts: { multiplier: 0.5 } } })).toBe(10 * MIN);
  });

  it('keeps 10 minutes without config', () => {
    expect(staleLimitMs({ command: 'publish', output: SUCCESS, config: null })).toBe(10 * MIN);
    expect(staleLimitMs({ command: 'publish', output: SUCCESS, config: undefined })).toBe(10 * MIN);
  });

  it('falls back to the defaults for invalid values', () => {
    const config = { timeouts: { publishing_result: 'abc', multiplier: -3 } };
    expect(staleLimitMs({ command: 'publish', output: '', config })).toBe(10 * MIN);
  });

  it('applies the bot wait to another command whose log ends on a publish confirmation', () => {
    const config = { timeouts: { publishing_result: 900, multiplier: 2 } };
    expect(staleLimitMs({ command: 'verify', output: SUCCESS, config })).toBe(32 * MIN);
    expect(staleLimitMs({ command: 'verify', output: `${SUCCESS}[INFO] weiter\n`, config })).toBe(15 * MIN);
  });
});

describe('lastBotLineForNotice', () => {
  it('strips timestamp, level and arrow from the last line', () => {
    expect(lastBotLineForNotice(`foo\n${SUCCESS}\n`)).toBe('ERFOLG: Anzeige mit ID 123 veröffentlicht');
  });

  it('truncates long lines', () => {
    const line = lastBotLineForNotice(`[INFO] ${'x'.repeat(300)}`);
    expect(line.length).toBe(120);
    expect(line.endsWith('…')).toBe(true);
  });

  it('is empty for an empty log', () => {
    expect(lastBotLineForNotice('')).toBe('');
  });
});
