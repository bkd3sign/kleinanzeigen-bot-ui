#!/usr/bin/env node
/**
 * Anonymises a legacy data file so it can be committed as a test fixture.
 *
 * Usage: node scripts/anonymize-legacy.mjs <input.json> [output.json]
 *
 * Known values only: a string leaf stays when it is an ISO date or datetime, a Kleinanzeigen date (d.m.yyyy) or one of the allowlisted enum
 * values (statuses, quota bucket names); every other string is replaced. An object key stays when it is a
 * date or one of the allowlisted structural names of the file's schema; every other key is replaced (numeric
 * ids are remapped). Numbers, booleans and the structure stay as they are. The script prints counters only,
 * never a value from the file: entries, ads, replaced fields and remaining real values (must be 0). The
 * output file is written only when nothing real remains.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ID_FIELD = /(^|_)(ad_?id|ads?|id|user_?id|ka_?user_?id|conversation_?id|message_?id)$/i;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
// Kleinanzeigen's own date format (`d.m.yyyy`) as the management list returns it.
const KA_DATE = /^\d{1,2}\.\d{1,2}\.\d{4}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;
const URL_START = /^https?:\/\//;

const isIdString = v => /^\d{6,}$/.test(v);

/** Structural key names and enum values of `.ad-stats.json` (src/types/stats.ts and the sync's status values). */
export const AD_STATS_ALLOWLIST = {
  keys: [
    'last_updated', 'schema_version', 'ads', 'current', 'history', 'price_suggestion', 'quota',
    'views', 'watchlist', 'replies', 'state', 'expires_at', 'activated_at', 'title', 'url', 'ka_order',
    'recommended', 'min', 'max', 'offers', 'for_input', 'fetched_at', 'buckets', 'bucket', 'newAds', 'liveAds',
  ],
  values: ['active', 'paused', 'expired', 'unknown', 'CONSUMER_GOODS', 'VEHICLE_PARTS'],
};

/**
 * Builds an anonymiser. Replacements stay consistent across calls. `originals` holds every real value that
 * was replaced and `generated` every replacement, for the final check. `allow` lists the keys and values
 * that stay; it defaults to the `.ad-stats.json` schema.
 */
export function createAnonymizer(allow = AD_STATS_ALLOWLIST) {
  const keys = new Set(allow.keys);
  const values = new Set(allow.values);
  const isAllowedValue = v => ISO_DATE.test(v) || KA_DATE.test(v) || values.has(v);
  const isAllowedKey = k => DATE_KEY.test(k) || keys.has(k);

  const maps = { id: new Map(), text: new Map(), email: new Map(), url: new Map() };
  const originals = new Set();
  const generated = new Set();
  const counters = { entries: 0, ads: 0, replaced: 0 };

  const remember = (map, value, make) => {
    originals.add(value);
    if (!map.has(value)) {
      const fake = make(map.size + 1);
      generated.add(fake);
      map.set(value, fake);
    }
    return map.get(value);
  };

  const fakeId = value => {
    const fake = remember(maps.id, String(value), n => String(5000000000 + n));
    counters.ads = maps.id.size;
    return typeof value === 'number' ? Number(fake) : fake;
  };

  /** Replacement for any string that is not allowlisted. */
  const fakeString = value => {
    if (isIdString(value)) return fakeId(value);
    if (URL_START.test(value)) return remember(maps.url, value, n => `https://example.test/p/${n}`);
    if (EMAIL.test(value)) return remember(maps.email, value, n => `user${n}@example.test`);
    return remember(maps.text, value, n => `Text ${n}`);
  };

  const walk = (node, key) => {
    if (Array.isArray(node)) return node.map(item => walk(item, key));
    if (node && typeof node === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(node)) {
        let newKey = k;
        if (!isAllowedKey(k)) {
          newKey = fakeString(k);
          counters.replaced++;
        }
        if (DATE_KEY.test(k)) counters.entries++;
        out[newKey] = walk(v, k);
      }
      return out;
    }
    if (typeof node === 'string') {
      if (node === '' || isAllowedValue(node)) return node;
      counters.replaced++;
      return fakeString(node);
    }
    if (typeof node === 'number' && ID_FIELD.test(key ?? '') && Number.isInteger(node) && node >= 100000) {
      counters.replaced++;
      return fakeId(node);
    }
    return node;
  };

  return { anonymize: doc => walk(doc, undefined), counters, originals, generated, isAllowedKey, isAllowedValue };
}

/** Every string leaf and key of a document. */
function* strings(node) {
  if (Array.isArray(node)) for (const item of node) yield* strings(item);
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      yield k;
      yield* strings(v);
    }
  } else if (typeof node === 'string') yield node;
}

/**
 * Real values left in the output: string leaves and keys that are neither a generated replacement nor
 * allowlisted, plus originals of 4+ characters (or ids) found as a substring. Must be 0.
 */
export function countRemaining(output, originals, generated = new Set(), allow = AD_STATS_ALLOWLIST) {
  const keys = new Set(allow.keys);
  const values = new Set(allow.values);
  let remaining = 0;
  for (const s of strings(output)) {
    if (s === '' || generated.has(s) || ISO_DATE.test(s) || KA_DATE.test(s) || DATE_KEY.test(s) || keys.has(s) || values.has(s)) continue;
    remaining++;
  }
  const text = JSON.stringify(output);
  for (const value of originals) {
    if (value.length < 4 && !/^\d+$/.test(value)) continue;
    if (text.includes(value)) remaining++;
  }
  return remaining;
}

/** Anonymise `text` (a JSON document) and return the new text with the counters. */
export function anonymizeText(text, allow = AD_STATS_ALLOWLIST) {
  const a = createAnonymizer(allow);
  const doc = a.anonymize(JSON.parse(text));
  const remaining = countRemaining(doc, a.originals, a.generated, allow);
  return { output: `${JSON.stringify(doc, null, 2)}\n`, counters: { ...a.counters, remaining } };
}

/** Reads `input`, writes `out` only when nothing real remains, prints counters. Returns the exit code. */
export function run(input, outArg, anonymize = anonymizeText) {
  let result;
  try {
    result = anonymize(fs.readFileSync(input, 'utf-8'));
  } catch (err) {
    // Only the error class: a parse message can quote file content.
    console.error(`Could not anonymise the file (${err?.name ?? 'Error'})`);
    return 1;
  }
  const c = result.counters;
  console.log(`entries=${c.entries} ads=${c.ads} replaced=${c.replaced} remaining=${c.remaining}`);
  if (c.remaining !== 0) return 1;
  const out = outArg ?? `${input.replace(/\.json$/, '')}.anon.json`;
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, result.output);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [input, outArg] = process.argv.slice(2);
  if (!input) {
    console.error('Usage: node scripts/anonymize-legacy.mjs <input.json> [output.json]');
    process.exit(2);
  }
  process.exit(run(input, outArg));
}
