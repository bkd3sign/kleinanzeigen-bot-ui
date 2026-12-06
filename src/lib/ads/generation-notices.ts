import type { GenerationNotice } from '@/lib/ai/messages';

type Toast = (type: GenerationNotice['type'], message: string) => void;

/** Shows what the generator wants the user to know (category not found, AI problem, photos left out). */
export function showGenerationNotices(result: { notices?: GenerationNotice[] }, toast: Toast): void {
  for (const notice of result.notices ?? []) toast(notice.type, notice.message);
}
