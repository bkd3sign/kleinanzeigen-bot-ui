'use client';

import { useMemo, type ReactNode, type Ref } from 'react';
import { LOG_LEVEL_LABEL, parseLogLine, sourceLabel, tokenizeLogMessage, type LogLevel, type LogTokenKind } from './logLine';
import styles from './LogTerminal.module.scss';

const LEVEL_CLASS: Record<LogLevel, string> = {
  info: styles.levelInfo,
  warn: styles.levelWarn,
  error: styles.levelError,
};

// Coloured message parts (the terminal's syntax colours)
const TOKEN_CLASS: Record<Exclude<LogTokenKind, 'text'>, string> = {
  url: styles.tokUrl,
  path: styles.tokPath,
  quote: styles.tokQuote,
  tag: styles.tokTag,
  number: styles.tokNumber,
};

const SIZE_CLASS = { page: '', compact: styles.bodyCompact, fill: styles.bodyFill } as const;

interface LogTerminalProps {
  lines: readonly string[];
  /** Text in the window bar, e.g. „Bot-Log — stdout/stderr“. */
  label: string;
  /** Controls at the right end of the bar. */
  actions?: ReactNode;
  emptyText: string;
  /** Marks this text in every line instead of the syntax colours. */
  search?: string;
  /** Workspace e-mail → display name for line sources. */
  userNames?: Readonly<Record<string, string>>;
  /** page: 30 lines tall; compact: grows up to 20 lines (dialogs); fill: takes the remaining height. */
  size?: keyof typeof SIZE_CLASS;
  bodyRef?: Ref<HTMLDivElement>;
  onScroll?: () => void;
}

/** Bot output in the dark terminal window, numbered and coloured the same everywhere (logs page, job dialog). */
export function LogTerminal({ lines, label, actions, emptyText, search = '', userNames = {}, size = 'page', bodyRef, onScroll }: LogTerminalProps) {
  // Parse and colour-tokenize once per line (live polling re-renders often); search shows its own highlight instead
  const parsedLines = useMemo(
    () => lines.map((l) => {
      const p = parseLogLine(l);
      return { ...p, tokens: search ? [] : tokenizeLogMessage(p.message) };
    }),
    [lines, search],
  );

  return (
    <div className={styles.terminal}>
      <div className={styles.terminalBar}>
        <span className={styles.dots} aria-hidden="true">
          <span className={`${styles.dot} ${styles.dotRed}`} />
          <span className={`${styles.dot} ${styles.dotAmber}`} />
          <span className={`${styles.dot} ${styles.dotGreen}`} />
        </span>
        <span className={styles.terminalLabel}>{label}</span>
        {actions}
      </div>
      <div className={`${styles.terminalBody} ${SIZE_CLASS[size]}`} ref={bodyRef} onScroll={onScroll}>
        {parsedLines.length === 0 ? (
          <div className={styles.empty}>{emptyText}</div>
        ) : (
          parsedLines.map((p, i) => (
            <div key={i} className={styles.line}>
              <span className={styles.lineNo} aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
              <span className={styles.lineText}>
                {p.source && <span className={styles.source} title={p.source}>[{sourceLabel(p.source, userNames)}]</span>}
                {p.time && <span className={styles.time}>{p.time}</span>}
                {p.level && <span className={`${styles.level} ${LEVEL_CLASS[p.level]}`}>[{LOG_LEVEL_LABEL[p.level]}]</span>}
                <span className={styles.message}>
                  {search
                    ? <HighlightedLine text={p.message} query={search} />
                    : p.tokens.map((t, k) => (t.kind === 'text' ? t.text : <span key={k} className={TOKEN_CLASS[t.kind]}>{t.text}</span>))}
                </span>
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function HighlightedLine({ text, query }: { text: string; query: string }) {
  const parts: ReactNode[] = [];
  const lowerText = text.toLowerCase();
  const lowerQuery = query.toLowerCase();
  let lastIndex = 0;
  let matchIndex = lowerText.indexOf(lowerQuery);

  while (matchIndex !== -1) {
    if (matchIndex > lastIndex) {
      parts.push(text.slice(lastIndex, matchIndex));
    }
    parts.push(
      <mark key={matchIndex} className={styles.highlight}>
        {text.slice(matchIndex, matchIndex + query.length)}
      </mark>,
    );
    lastIndex = matchIndex + query.length;
    matchIndex = lowerText.indexOf(lowerQuery, lastIndex);
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return <>{parts}</>;
}
