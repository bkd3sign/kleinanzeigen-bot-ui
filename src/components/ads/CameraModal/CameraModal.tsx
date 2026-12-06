'use client';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Button, Modal, Spinner, TileRemoveButton, UiIcon, showConfirm, useToast } from '@/components/ui';
import { useCamera } from '@/hooks/useCamera';
import { makeThumbnail, normalizeImageForUpload } from '@/lib/images/normalize-client';
import styles from './CameraModal.module.scss';

interface CameraModalProps {
  open: boolean;
  onClose: () => void;
  /** All shots of the session, in the order they were taken. */
  onDone: (files: File[]) => void;
}

/** One shot of the session: the preview is built once, right after the capture, and lives as long as the shot. */
interface ShotEntry {
  id: number;
  file: File;
  previewUrl: string | null;
}

/** Small preview of one shot (never the full-size image). Memoised: other shots coming and going leave it untouched. */
const Shot = memo(function Shot({ id, previewUrl, index, onRemove }: { id: number; previewUrl: string | null; index: number; onRemove: (id: number) => void }) {
  return (
    <li className={styles.shot}>
      {previewUrl ? <img src={previewUrl} alt={`Foto ${index + 1}`} className={styles.shotImg} /> : <span className={styles.shotPlaceholder}><Spinner size="sm" /></span>}
      <TileRemoveButton onClick={() => onRemove(id)} aria-label={`Foto ${index + 1} entfernen`} />
    </li>
  );
});

/**
 * In-app camera for several photos in a row. Without a usable camera (permission denied, no camera, no HTTPS) the
 * system camera app takes over through a file input. `Fertig` hands every shot to the gallery's normal add path.
 */
export function CameraModal({ open, onClose, onDone }: CameraModalProps) {
  const { toast } = useToast();
  const { videoRef, state, facing, flip, capture } = useCamera(open);
  const [shots, setShots] = useState<ShotEntry[]>([]);
  const [capturing, setCapturing] = useState(false);
  const fallbackInputRef = useRef<HTMLInputElement>(null);
  const confirmingRef = useRef(false);
  const nextId = useRef(0);
  // Shots that are still in the strip; a preview that finishes after its shot is gone is dropped at once.
  const aliveIds = useRef(new Set<number>());
  // Object URLs of the previews by shot id; every one is revoked with its shot, on close and on unmount.
  const previews = useRef(new Map<number, string>());

  const dropPreview = useCallback((id: number): void => {
    const url = previews.current.get(id);
    if (url) URL.revokeObjectURL(url);
    previews.current.delete(id);
  }, []);

  const dropAll = useCallback((): void => {
    for (const url of previews.current.values()) URL.revokeObjectURL(url);
    previews.current.clear();
    setShots([]);
  }, []);

  const addShot = useCallback((file: File): void => {
    const id = nextId.current++;
    aliveIds.current.add(id);
    setShots((prev) => [...prev, { id, file, previewUrl: null }]);
    makeThumbnail(file, 128)
      .then((url) => {
        // Removed or closed meanwhile: nobody will ever show it.
        if (!aliveIds.current.has(id)) { URL.revokeObjectURL(url); return; }
        previews.current.set(id, url);
        setShots((prev) => prev.map((s) => (s.id === id ? { ...s, previewUrl: url } : s)));
      })
      .catch(() => undefined);
  }, []);

  const removeShot = useCallback((id: number): void => {
    aliveIds.current.delete(id);
    dropPreview(id);
    setShots((prev) => prev.filter((s) => s.id !== id));
  }, [dropPreview]);

  // A closed dialog keeps no photos.
  useEffect(() => {
    if (!open) { aliveIds.current.clear(); dropAll(); }
  }, [open, dropAll]);
  useEffect(() => () => { aliveIds.current.clear(); for (const url of previews.current.values()) URL.revokeObjectURL(url); }, []);

  const shoot = async (): Promise<void> => {
    if (capturing) return;
    setCapturing(true);
    try {
      addShot(await capture());
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Foto konnte nicht aufgenommen werden');
    } finally {
      setCapturing(false);
    }
  };

  const addFromCameraApp = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    for (const file of picked) {
      const result = await normalizeImageForUpload(file);
      if ('error' in result) toast('error', `${file.name}: ${result.error}`);
      else addShot(result.file);
    }
  };

  const noLiveCamera = state === 'denied' || state === 'unsupported';
  const done = (): void => {
    onDone(shots.map((s) => s.file));
    onClose();
  };
  // Photos not handed over yet are lost on close: ask first (Escape reaches this twice while the question is open).
  const requestClose = async (): Promise<void> => {
    if (shots.length === 0) { onClose(); return; }
    if (confirmingRef.current) return;
    confirmingRef.current = true;
    try {
      const discard = await showConfirm(
        'Fotos verwerfen?',
        `${shots.length === 1 ? 'Das aufgenommene Foto wurde' : `${shots.length} aufgenommene Fotos wurden`} noch nicht übernommen.`,
        'Verwerfen',
        'Weiter aufnehmen',
        undefined,
        'dangerSolid',
      );
      if (discard) onClose();
    } finally {
      confirmingRef.current = false;
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => { void requestClose(); }}
      title="Foto aufnehmen"
      description="Mach Fotos direkt für deine Anzeige."
      icon={
        <UiIcon name="camera" size={null} />
      }
      fullScreenMobile
      footer={
        <>
          <Button variant="secondary" size="sm" className="touchTarget" onClick={() => { void requestClose(); }}>Abbrechen</Button>
          <Button variant="primary" size="sm" className="touchTarget" onClick={done} disabled={shots.length === 0}>{`Fertig (${shots.length})`}</Button>
        </>
      }
    >
      <div className={styles.camera}>
        {noLiveCamera ? (
          <div className={styles.fallback}>
            <p className={styles.fallbackText}>
              {state === 'denied'
                ? 'Der Zugriff auf die Kamera ist nicht erlaubt. Du kannst ihn in den Browser-Einstellungen freigeben oder die Kamera-App deines Geräts nutzen.'
                : 'In diesem Browser ist keine Kamera verfügbar. Du kannst die Kamera-App deines Geräts nutzen.'}
            </p>
            <Button variant="primary" onClick={() => fallbackInputRef.current?.click()} className="touchTarget">Kamera-App öffnen</Button>
          </div>
        ) : (
          <div className={styles.viewfinder}>
            <video
              ref={videoRef}
              className={`${styles.video} ${facing === 'user' ? styles.videoMirrored : ''}`}
              autoPlay
              playsInline
              muted
              aria-label="Kameravorschau"
            />
            {state !== 'live' && <div className={styles.starting}><Spinner size="md" /></div>}
            <div className={styles.controls}>
              <Button variant="darkSecondary" size="icon" className={styles.flipBtn} onClick={flip} aria-label="Kamera wechseln" disabled={state !== 'live'}>
                <UiIcon name="refreshPair" size={22} />
              </Button>
              {/* Not `disabled` while a shot is taken: a disabled button drops the keyboard focus, and the next Enter would hit another control. */}
              <Button variant="bare" className={styles.shutter} onClick={shoot} aria-label="Foto aufnehmen" aria-busy={capturing} disabled={state !== 'live'} />
            </div>
          </div>
        )}

        <input
          ref={fallbackInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className={styles.hiddenInput}
          onChange={addFromCameraApp}
          data-testid="camera-fallback-input"
        />

        <p className={styles.count} aria-live="polite">
          {shots.length === 0 ? 'Noch keine Fotos aufgenommen' : `${shots.length} ${shots.length === 1 ? 'Foto' : 'Fotos'} aufgenommen`}
        </p>
        {shots.length > 0 && (
          <ul className={styles.strip}>
            {shots.map((shot, index) => (
              <Shot key={shot.id} id={shot.id} previewUrl={shot.previewUrl} index={index} onRemove={removeShot} />
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
