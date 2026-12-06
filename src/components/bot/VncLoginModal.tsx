'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/Button/Button';
import { CloseButton } from '@/components/ui/CloseButton/CloseButton';
import { Input } from '@/components/ui/Input/Input';
import { Spinner } from '@/components/ui/Spinner/Spinner';
import { useToast } from '@/components/ui/Toast/ToastProvider';
import { api } from '@/lib/api/client';
import { useVncLoginLoop } from '@/hooks/useVncLogin';
import { useWakeLock } from '@/hooks/useWakeLock';
import { useKleinanzeigenLoginReset } from '@/hooks/useKleinanzeigenLoginReset';
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock';
import { VncLoopNotice } from './VncLoopNotice';
import { IconTile } from '@/components/ui/IconTile/IconTile';
import { UiIcon } from '@/components/ui/UiIcon/UiIcon';
import styles from './VncLoginModal.module.scss';

export interface VncLoginModalProps {
  open: boolean;
  onClose: () => void;
  /** null while the session is still starting — the modal shows a connecting state. */
  token: string | null;
  /** A bot job runs in this browser: keep the screen size, only scale the picture (see buildBrowserUrl). */
  scaleToFit?: boolean;
}

// noVNC endpoint params (the token routes websockify to the workspace's Xvnc): resize=remote (Xvnc follows the iframe) or
// resize=scale while a job runs (noVNC scales, the bot keeps its desktop layout), reconnect=true, quality=3, compression=9;
// `path` stays LAST as it carries the ?token= for websockify.
export function buildBrowserUrl(token: string, scaleToFit = false): string {
  const resize = scaleToFit ? 'scale' : 'remote';
  return `/bot-browser/vnc.html?autoconnect=true&reconnect=true&reconnect_delay=2000&resize=${resize}&quality=3&compression=9&path=bot-browser/websockify?token=${token}`;
}

// Hide noVNC control-bar buttons that duplicate the modal's own controls (fullscreen, clipboard,
// disconnect) or expose settings with negligible effect on this tiny login view (quality/
// compression/depth). The keyboard toggle stays — the only way to type on touch devices.
export const VNC_HIDDEN_CONTROL_IDS = [
  'noVNC_view_drag_button',
  'noVNC_settings_button',
  'noVNC_power_button',
  'noVNC_fullscreen_button',
  'noVNC_clipboard_button',
  'noVNC_disconnect_button',
] as const;

const VNC_DECLUTTER_STYLE_ID = 'kab-vnc-declutter';

// Double-ID selectors (#noVNC_control_bar #<id>) outrank noVNC's own show rule
// `#noVNC_control_bar .noVNC_button` (specificity 2,0,0 > 1,1,0), so the buttons stay hidden
// even after noVNC re-evaluates control visibility on connect — no !important needed.
export function buildVncDeclutterCss(): string {
  return `${VNC_HIDDEN_CONTROL_IDS.map(id => `#noVNC_control_bar #${id}`).join(',')}{display:none}`;
}

// Same-origin: the noVNC iframe is served from our own host under /bot-browser/, so we can
// reach its document (the keydown listener in the modal already relies on this). Idempotent —
// the style id guards against re-injection on reconnect/reload.
function hideNoVncControls(doc: Document | null | undefined): void {
  if (!doc || doc.getElementById(VNC_DECLUTTER_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = VNC_DECLUTTER_STYLE_ID;
  style.textContent = buildVncDeclutterCss();
  doc.head?.appendChild(style);
}

const GLOBE_ICON = <UiIcon name="globeAlt" size={null} />;

const EXPAND_ICON = <UiIcon name="maximizeCorners" size={14} />;

export function VncLoginModal({ open, onClose, token, scaleToFit = false }: VncLoginModalProps) {
  useWakeLock(open);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const { toast } = useToast();
  const loop = useVncLoginLoop();
  const loginReset = useKleinanzeigenLoginReset();
  const [pasteText, setPasteText] = useState('');
  const [pasting, setPasting] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  // Elapsed seconds in the connecting state: gives visible progress and a realistic
  // expectation (a cold Xvnc+Chromium boot on a small VM can take a bit). Reset once the
  // token arrives (connected) or the modal closes.
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!open || token) { setElapsed(0); return; }
    const startedAt = Date.now();
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(id);
  }, [open, token]);

  // Forward text to the remote browser's focused field via CDP (server-side).
  const sendPaste = useCallback(async (raw: string): Promise<void> => {
    const value = raw.trim();
    if (!value || pasting) return;
    setPasting(true);
    try {
      await api.put('/api/bot/vnc', { text: value });
      setPasteText('');
      toast('success', 'In das fokussierte Feld eingefügt.');
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Einfügen fehlgeschlagen.');
    } finally {
      setPasting(false);
    }
  }, [pasting, toast]);

  // Stable refs so the key-handling effect never needs to re-run on each change.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const sendPasteRef = useRef(sendPaste);
  sendPasteRef.current = sendPaste;
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const fullscreenRef = useRef(fullscreen);
  fullscreenRef.current = fullscreen;

  useBodyScrollLock(open);

  // Key handling: Escape exits fullscreen first (else closes). Cmd/Ctrl+V reads the OS clipboard and types it into the
  // remote field via CDP, intercepted before noVNC forwards Meta+V. Listeners: iframe (focus in the embedded browser)
  // and document (focus in the modal).
  useEffect(() => {
    if (!open) return;

    function escape(): void {
      if (fullscreenRef.current) setFullscreen(false);
      else onCloseRef.current();
    }

    function onIframeKey(e: KeyboardEvent): void {
      if (e.key === 'Escape') { escape(); return; }
      if ((e.key === 'v' || e.key === 'V') && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        e.stopPropagation();
        navigator.clipboard.readText()
          .then(text => sendPasteRef.current(text))
          .catch(() => toastRef.current('error', 'Zwischenablage nicht lesbar — nutze das Einfügen-Feld unten.'));
      }
    }

    function onDocKey(e: KeyboardEvent): void {
      if (e.key === 'Escape') { e.preventDefault(); escape(); }
    }

    const iframe = iframeRef.current;
    function attach(): void {
      try {
        iframe?.contentWindow?.addEventListener('keydown', onIframeKey, true);
        hideNoVncControls(iframe?.contentDocument);
      } catch { /* cross-origin guard */ }
    }
    iframe?.addEventListener('load', attach);
    attach();
    document.addEventListener('keydown', onDocKey, true);

    return () => {
      iframe?.removeEventListener('load', attach);
      try { iframe?.contentWindow?.removeEventListener('keydown', onIframeKey, true); } catch { /* ignore */ }
      document.removeEventListener('keydown', onDocKey, true);
    };
    // token is a dep so the listeners re-attach when the iframe mounts after the
    // optimistic connecting state (the iframe only renders once token is set).
  }, [open, token]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div className={styles.overlay} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`${styles.window} ${fullscreen ? styles.windowFullscreen : ''}`} role="dialog" aria-modal="true" aria-label="Bei Kleinanzeigen anmelden">
        <div className={styles.header}>
          <IconTile>{GLOBE_ICON}</IconTile>
          <div className={styles.headerText}>
            <h2 className={styles.title}>Bei Kleinanzeigen anmelden</h2>
            <p className={styles.description}>Einmal manuell anmelden. Wird’s geblockt: kurz warten oder neu laden.</p>
          </div>
          <div className={styles.headerBtns}>
            {fullscreen ? (
              <Button type="button" variant="danger" size="sm" onClick={() => { setFullscreen(false); onClose(); }}>
                <UiIcon name="close" size={14} /> Schließen
              </Button>
            ) : (
              <>
                <Button type="button" variant="outline" size="iconSm" onClick={() => setFullscreen(true)} title="Vollbild" aria-label="Vollbild">
                  {EXPAND_ICON}
                </Button>
                <CloseButton onClick={onClose} />
              </>
            )}
          </div>
        </div>

        {loop && <VncLoopNotice state={loop} busy={loginReset.pending} onReset={() => { void loginReset.reset({ restart: true }); }} />}

        <div className={styles.body}>
          <div className={styles.panel}>
            {token ? (
              <>
                <iframe
                  ref={iframeRef}
                  src={buildBrowserUrl(token, scaleToFit)}
                  className={styles.frame}
                  title="Kleinanzeigen-Browser"
                  allow="clipboard-read; clipboard-write"
                />

                <form
                  className={styles.pasteBar}
                  onSubmit={(e) => { e.preventDefault(); void sendPaste(pasteText); }}
                >
                  <Input
                    type="password"
                    value={pasteText}
                    onChange={(e) => setPasteText(e.target.value)}
                    placeholder="Cmd+V im Browser — oder hier einfügen"
                    autoComplete="off"
                    aria-label="Text in das fokussierte Feld einfügen"
                  />
                  <Button type="submit" variant="primary" size="sm" disabled={pasting || !pasteText.trim()}>
                    {pasting ? 'Wird eingefügt…' : 'Einfügen'}
                  </Button>
                </form>
              </>
            ) : (
              <div className={styles.connecting}>
                <Spinner size="lg" />
                <p className={styles.connectingTitle}>Browser wird gestartet…</p>
                <p className={styles.hint}>
                  {elapsed < 8
                    ? 'Chromium startet und verbindet sich — meist nur ein paar Sekunden.'
                    : elapsed < 30
                      ? 'Erster Start nach längerer Pause dauert etwas länger — bitte kurz warten.'
                      : 'Der Start dauert länger als üblich — noch einen Moment Geduld, das Fenster verbindet automatisch.'}
                </p>
                {elapsed >= 3 && <p className={styles.connectingElapsed}>{elapsed}s</p>}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
