import { createContext, useContext, type ReactNode } from 'react';
import { Spinner } from '../Spinner/Spinner';
import { UiIcon } from '../UiIcon/UiIcon';
import styles from './SamplePreview.module.scss';

/** `sample`: the data is settled and there is none to show; `loading`: the data is on its way. */
export type SampleState = 'sample' | 'loading';

const InSampleContext = createContext(false);

/** Whether the caller is drawn inside a sample body: links there must not point anywhere. */
export const useInSample = (): boolean => useContext(InSampleContext);

/** Marks everything below as part of a sample body (for a card that builds its own body instead of using `SamplePreview`). */
export function SampleScope({ active, children }: { active: boolean; children: ReactNode }) {
  return <InSampleContext.Provider value={active}>{children}</InSampleContext.Provider>;
}

interface SampleMessageProps {
  /** Why the card has no data of its own, in one line. */
  title?: string;
  message: string;
  state?: SampleState;
  /** The data could not be read: the title takes the warning tone and a warning mark, so it never reads like an empty card. */
  failed?: boolean;
}

/**
 * The message of a sample preview, centred over the nearest positioned ancestor. It sits on a soft light area and carries a
 * sample label; while the data loads a spinner stands there instead.
 */
export function SampleMessage({ title, message, state = 'sample', failed = false }: SampleMessageProps) {
  if (state === 'loading') {
    return <div className={styles.message}><Spinner /></div>;
  }
  return (
    <div className={styles.message}>
      <div className={styles.copy}>
        <span className={styles.label}>Beispiel</span>
        {title && (
          <strong className={failed ? `${styles.title} ${styles.failed}` : styles.title}>
            {failed && <UiIcon name="warningShort" size="xs-minus" />}
            {title}
          </strong>
        )}
        <span className={styles.text}>{message}</span>
      </div>
    </div>
  );
}

interface SamplePreviewProps extends SampleMessageProps {
  /** The widget body drawn with sample data: shown grey and faint, never reachable. Only its size counts while loading. */
  children: ReactNode;
  /** The data just arrived: the sample fades in. */
  reveal?: boolean;
  /** The preview brings its own positioned box; without it the message centres over the nearest positioned ancestor (a `Panel`). */
  standalone?: boolean;
}

/**
 * Body of a card that has no data yet, drawn with sample data: greyscale, very faint, inert and hidden from assistive tech.
 * The message sits centred over the nearest positioned ancestor (the whole card), on a soft light area that fades the
 * sample around the text only. Screen readers get the message and nothing else. While the data loads the body keeps its
 * space but stays invisible, so the card does not change height when the real data arrives.
 */
export function SamplePreview({ children, title, message, state = 'sample', failed, reveal = false, standalone = false }: SamplePreviewProps) {
  const body = [styles.sample, state === 'sample' ? (reveal ? styles.reveal : '') : styles.hidden].filter(Boolean).join(' ');
  const content = (
    <>
      <div className={body} aria-hidden="true" inert>
        <SampleScope active>{children}</SampleScope>
      </div>
      <SampleMessage title={title} message={message} state={state} failed={failed} />
    </>
  );
  return standalone ? <div className={styles.host}>{content}</div> : content;
}
