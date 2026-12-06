// Client-safe helpers (no Node imports): shared by the chat view and the responder's send limits.

/** Same prefix match as the chat bubbles: KA previews may truncate the sent text. */
export function isAutoSentText(text: string, autoTexts: readonly string[]): boolean {
  return autoTexts.some((ai) => ai.startsWith(text) || text.startsWith(ai));
}

/** Automatic replies in a row since the seller last wrote by hand (inbound messages don't reset). */
export function consecutiveAutoReplies(
  messages: ReadonlyArray<{ boundness: string; textShort: string }>,
  autoTexts: readonly string[],
): number {
  let count = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.boundness !== 'OUTBOUND') continue;
    if (!isAutoSentText(m.textShort, autoTexts)) break;
    count++;
  }
  return count;
}
