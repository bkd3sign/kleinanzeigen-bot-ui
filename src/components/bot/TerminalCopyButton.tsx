'use client';

import { useCallback, useEffect, useRef } from 'react';
import { Button, UiIcon, useToast } from '@/components/ui';
import { copyText } from '@/lib/clipboard';

interface TerminalCopyButtonProps {
  lines: readonly string[];
  /** Toast on success, e.g. „Logs kopiert“. */
  doneText: string;
  title: string;
  /** The C key copies too, unless focus is in a field or text is selected (dialogs only, not page-wide). */
  shortcut?: boolean;
}

/** „Kopieren“ in a terminal window bar: copies the given lines and reports the result as a toast. */
export function TerminalCopyButton({ lines, doneText, title, shortcut }: TerminalCopyButtonProps) {
  const { toast } = useToast();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const handleCopy = useCallback(async () => {
    if (lines.length === 0) {
      toast('error', 'Keine Ausgabe zum Kopieren vorhanden');
      return;
    }
    if (await copyText(lines.join('\n'))) toast('success', doneText);
    else toast('error', 'Kopieren nicht möglich – bitte Text markieren und von Hand kopieren');
  }, [lines, doneText, toast]);

  useEffect(() => {
    if (!shortcut) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'c' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"], [role="textbox"]')) return;
      if (window.getSelection()?.toString()) return;
      // A dialog opened over this one (VNC login, confirmation) owns the keyboard: copy only while our
      // dialog is the top-most visible one, whatever element the key arrived on (body focus included).
      const top = [...document.querySelectorAll('[role="dialog"]:not([aria-hidden="true"])')].at(-1);
      if (!top?.contains(buttonRef.current)) return;
      e.preventDefault();
      void handleCopy();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [shortcut, handleCopy]);

  return (
    <Button ref={buttonRef} variant="darkSecondary" size="sm" onClick={handleCopy} title={title}>
      <UiIcon name="clipboard" size="xs-minus" strokeWidth={2} />
      Kopieren
    </Button>
  );
}
