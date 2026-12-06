// Robustly parse JSON from an AI response (strips markdown fences, extracts the first object,
// repairs unescaped control characters inside strings).
export function parseAiJson(content: string): Record<string, unknown> {
  let cleaned = content.trim();

  if (cleaned.startsWith('```')) {
    cleaned = cleaned.split('\n').slice(1).join('\n');
    cleaned = cleaned.replace(/```\s*$/, '').trim();
  }

  if (!cleaned.startsWith('{')) {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end !== -1) cleaned = cleaned.slice(start, end + 1);
  }

  try {
    return JSON.parse(cleaned);
  } catch {
    cleaned = cleaned.replace(/\r\n/g, '\n');
    let repaired = '';
    let inString = false;
    let escape = false;
    for (const ch of cleaned) {
      if (escape) {
        repaired += ch;
        escape = false;
        continue;
      }
      if (ch === '\\' && inString) {
        repaired += ch;
        escape = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        repaired += ch;
        continue;
      }
      if (inString) {
        if (ch === '\n') {
          repaired += '\\n';
          continue;
        }
        if (ch === '\t') {
          repaired += '\\t';
          continue;
        }
      }
      repaired += ch;
    }
    return JSON.parse(repaired);
  }
}

/** The answer's fields when it is a plain JSON object; null for text, null, numbers, lists or unparsable answers. */
export function parseAiObject(content: string): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = parseAiJson(content);
  } catch {
    return null;
  }
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? Object.fromEntries(Object.entries(parsed)) : null;
}
