import { describe, it, expect } from 'vitest';
import { validateBotCommand, validateReplayCommand, ApiError } from '../validation';

describe('validateBotCommand flag allowlist', () => {
  it.each([
    'publish',
    'publish --ads=due',
    'publish --ads=1,2,3 --keep-old --verbose',
    'publish --force',
    'update --ads=changed -v',
    'download --ads=drafts',
    'delete --ads=123',
    'verify --verbose',
    'update-check',
  ])('accepts GUI-generated command: %s', (cmd) => {
    expect(() => validateBotCommand(cmd)).not.toThrow();
  });

  it.each([
    'verify --workspace-mode=xdg --config=/tmp/other.yaml',
    'verify --config=/tmp/other.yaml',
    'verify --conf=/tmp/other.yaml',
    'verify --workspace-mode=xdg',
    'publish --ads=due --logfile=/tmp/x',
    'verify --ads=all',
    'verify --force',
    'update --force',
    'update --ads=due',
    'extend --ads=changed',
    'publish --ads=due --ads=all',
    'publish --ads=due;rm',
    'publish extra',
    'publish --lang=en',
  ])('rejects smuggled or invalid flags: %s', (cmd) => {
    expect(() => validateBotCommand(cmd)).toThrow(ApiError);
  });

  it('replay allows GUI-only commands but applies the same flag rules', () => {
    expect(() => validateReplayCommand('list --verbose')).not.toThrow();
    expect(() => validateReplayCommand('status')).not.toThrow();
    expect(() => validateReplayCommand('list --config=/tmp/x.yaml')).toThrow(ApiError);
    expect(() => validateReplayCommand('version')).toThrow(ApiError);
    expect(() => validateBotCommand('list')).toThrow(ApiError);
  });

  it('replays draft with --ads=new only; a schedule may not run it', () => {
    expect(() => validateReplayCommand('draft --ads=new')).not.toThrow();
    expect(() => validateReplayCommand('draft --ads=new --verbose')).not.toThrow();
    expect(() => validateReplayCommand('draft --ads=all')).toThrow(ApiError);
    expect(() => validateReplayCommand('draft --force')).toThrow(ApiError);
    expect(() => validateBotCommand('draft --ads=new')).toThrow(ApiError);
  });

  it('replays sync-status (all or ids); a schedule may not run it', () => {
    expect(() => validateReplayCommand('sync-status --ads=all --verbose')).not.toThrow();
    expect(() => validateReplayCommand('sync-status --ads=12,13')).not.toThrow();
    expect(() => validateReplayCommand('sync-status --ads=new')).toThrow(ApiError);
    expect(() => validateBotCommand('sync-status --ads=all')).toThrow(ApiError);
  });

  it('lets an MFA retry replay delete --ads=online-all, never a schedule', () => {
    expect(() => validateReplayCommand('delete --ads=online-all --verbose')).not.toThrow();
    expect(() => validateBotCommand('delete --ads=online-all')).toThrow(ApiError);
    expect(() => validateReplayCommand('extend --ads=online-all')).toThrow(ApiError);
  });

  it('replays fields only with a safe --category, never as a schedule or on another command', () => {
    expect(() => validateReplayCommand('fields --category=210/217 --verbose')).not.toThrow();
    expect(() => validateReplayCommand('fields --category=Fahrräder')).not.toThrow();
    expect(() => validateReplayCommand('fields --category=../x')).toThrow(ApiError);
    expect(() => validateReplayCommand('publish --category=210/217')).toThrow(ApiError);
    expect(() => validateBotCommand('fields --category=210/217')).toThrow(ApiError);
  });
});
