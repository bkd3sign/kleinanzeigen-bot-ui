import { describe, it, expect } from 'vitest';
import path from 'path';
import { scopeAdFilesForCommand, archiveFreeAdFilePatterns } from '../ad-files-scope';

const ARCHIVE_FREE = archiveFreeAdFilePatterns();

const workspace = path.join(path.sep, 'ws');

const scoped = (command: string, config: Record<string, unknown> = {}): unknown => {
  const merged = { ...config };
  scopeAdFilesForCommand(merged, command, workspace);
  return merged.ad_files;
};

describe('scopeAdFilesForCommand', () => {
  it('skips the archive for keyword runs that ignore inactive ads anyway', () => {
    for (const command of ['publish --ads=due', 'publish --ads=all --force', 'update --ads=changed', 'extend --ads=all', 'verify', 'publish', 'draft --ads=new', 'draft']) {
      expect(scoped(command), command).toEqual(ARCHIVE_FREE);
    }
  });

  // download --ads=new dedupes against every local ad, archived ones included; delete/reserve/activate
  // may target an archived ad that is still online.
  it('keeps the archive for commands that need archived ads', () => {
    for (const command of ['download --ads=new', 'download --ads=all', 'delete --ads=123', 'reserve --ads=all', 'activate --ads=all', 'status', 'list', 'sync-status --ads=all', 'sync-status']) {
      expect(scoped(command), command).toBeUndefined();
    }
  });

  it('keeps the archive when explicit ad ids are named', () => {
    expect(scoped('update --ads=123,456')).toBeUndefined();
    expect(scoped('extend --ads=123')).toBeUndefined();
  });

  it('replaces the bot default pattern written by create-config', () => {
    expect(scoped('publish --ads=due', { ad_files: ['./**/ad_*.{json,yml,yaml}'] })).toEqual(ARCHIVE_FREE);
  });

  it('never touches user-defined patterns', () => {
    const custom = ['./downloaded-ads/**/*.yaml'];
    expect(scoped('publish --ads=due', { ad_files: custom })).toEqual(custom);
  });
});
