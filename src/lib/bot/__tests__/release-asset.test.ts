import { describe, it, expect } from 'vitest';
import { findReleaseAsset, releaseBuildInfo, botAssetName } from '../release-asset';

describe('releaseBuildInfo', () => {
  it('reads the short commit and publish date of a rolling release', () => {
    expect(releaseBuildInfo({ target_commitish: '2687db605f1b6d1aae5b11320deb6a3667bd9aaa', published_at: '2026-11-15T12:32:47Z', assets: [] }))
      .toEqual({ commit: '2687db6', publishedAt: '2026-11-15T12:32:47Z' });
  });

  it('returns nulls for a branch name or missing fields', () => {
    expect(releaseBuildInfo({ target_commitish: 'main', assets: [] })).toEqual({ commit: null, publishedAt: null });
    expect(releaseBuildInfo(null)).toEqual({ commit: null, publishedAt: null });
  });
});

describe('botAssetName', () => {
  it('maps platform and arch to the release asset', () => {
    expect(botAssetName('linux', 'x64')).toBe('kleinanzeigen-bot-linux-amd64');
    expect(botAssetName('linux', 'arm64')).toBe('kleinanzeigen-bot-linux-arm64');
    expect(botAssetName('darwin', 'arm64')).toBe('kleinanzeigen-bot-darwin-arm64');
  });

  it('throws for unsupported platforms', () => {
    expect(() => botAssetName('win32', 'x64')).toThrow();
  });
});

const HASH = '942f0c4a72de9a6c1ac46673c285f43f6c6a6e728f3c2affed383206b13a15b0';
const ASSETS = 'https://api.github.com/repos/Second-Hand-Friends/kleinanzeigen-bot/releases/assets';
const URL_ARM = `${ASSETS}/2`;

const release = {
  assets: [
    { name: 'kleinanzeigen-bot-darwin-amd64', url: `${ASSETS}/1`, size: 100, digest: `sha256:${'1'.repeat(64)}` },
    { name: 'kleinanzeigen-bot-darwin-arm64', url: URL_ARM, size: 14334624, digest: `sha256:${HASH.toUpperCase()}` },
  ],
};

describe('findReleaseAsset', () => {
  it('returns the API url, size and normalized hash of the named asset', () => {
    expect(findReleaseAsset(release, 'kleinanzeigen-bot-darwin-arm64')).toEqual({ url: URL_ARM, size: 14334624, sha256: HASH });
  });

  it('throws when the asset is not in the release', () => {
    expect(() => findReleaseAsset(release, 'kleinanzeigen-bot-linux-arm64')).toThrow('fehlt im Release');
  });

  it('throws for an unexpected payload instead of installing unverified', () => {
    expect(() => findReleaseAsset({ message: 'Not Found' }, 'kleinanzeigen-bot-darwin-arm64')).toThrow('fehlt im Release');
  });

  it('rejects an asset URL outside the bot repository', () => {
    const payload = { assets: [{ name: 'a', url: 'https://evil.example/releases/assets/2', size: 1, digest: `sha256:${HASH}` }] };
    expect(() => findReleaseAsset(payload, 'a')).toThrow('Unerwartete Download-Adresse');
  });

  it('ignores malformed unrelated assets', () => {
    const payload = { assets: [{ name: 'other', url: 'https://elsewhere.example/x' }, ...release.assets] };
    expect(findReleaseAsset(payload, 'kleinanzeigen-bot-darwin-arm64').url).toBe(URL_ARM);
  });

  it('throws when the size is missing', () => {
    const payload = { assets: [{ name: 'a', url: URL_ARM, digest: `sha256:${HASH}` }] };
    expect(() => findReleaseAsset(payload, 'a')).toThrow('Keine Dateigröße');
  });

  it.each([null, undefined, 'md5:abc', `sha256:${HASH.slice(1)}`])('throws when the digest is %s', (digest) => {
    const payload = { assets: [{ name: 'a', url: URL_ARM, size: 1, digest }] };
    expect(() => findReleaseAsset(payload, 'a')).toThrow('Keine SHA256-Prüfsumme');
  });
});
