'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api/client';
import { Button, ImagePreview, Spinner, UiIcon, useToast } from '@/components/ui';
import { CameraModal } from '@/components/ads/CameraModal/CameraModal';
import { cameraSupported } from '@/hooks/useCamera';
import { adImageCapMessage, filterImageCandidates } from '@/lib/images/formats';
import { prepareImageBatch, preparingLabel } from '@/lib/images/prepare';
import styles from './ImageGallery.module.scss';
import { useSaveData } from '@/hooks/useSaveData';
import { thumbUrl } from '@/lib/images/thumb-url';
import { GALLERY_TILE_DRAG_TYPE, getDropIntent } from './dropIntent';
import { ImageGalleryTile, type TileDragHandlers } from './ImageGalleryTile';
import { useTouchReorder } from '@/hooks/useTouchReorder';

interface ImageGalleryProps {
  images: string[];
  adFile?: string;
  isEdit?: boolean;
  initialFiles?: File[];
  pendingFilesRef?: React.MutableRefObject<File[]>;
  onChange: (images: string[]) => void;
  onDropHandlerReady?: (handler: (files: File[]) => void) => void;
  /** True while photos are being normalized or uploaded: the parent must not save the ad meanwhile. */
  onBusyChange?: (busy: boolean) => void;
}

export function ImageGallery({ images, adFile, isEdit = false, initialFiles, pendingFilesRef, onChange, onDropHandlerReady, onBusyChange }: ImageGalleryProps) {
  const { toast } = useToast();
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const focusAfterMove = useRef<{ index: number; dir: 'left' | 'right' } | null>(null);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [uploading, setUploading] = useState(false);
  const [preparing, setPreparing] = useState<{ done: number; total: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const captureInputRef = useRef<HTMLInputElement>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  // Decided after mount (server and client must render the same markup): in-app camera where the browser has one, a
  // touch device without it still reaches the system camera through the capture input.
  const [canTakePhoto, setCanTakePhoto] = useState(false);
  useEffect(() => {
    setCanTakePhoto(cameraSupported() || navigator.maxTouchPoints > 0);
  }, []);
  const galleryRef = useRef<HTMLDivElement>(null);

  // Authoritative source of current images — updated IMMEDIATELY on every change,
  // not waiting for React's re-render cycle. Solves stale closure on iOS camera.
  const imagesRef = useRef(images);
  imagesRef.current = images;

  // Stable onChange ref so callbacks don't re-create when parent re-renders
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // Update images: writes to ref IMMEDIATELY then notifies parent via onChange.
  // This ensures sequential uploads (iOS camera) always see the latest state.
  const updateImages = useCallback((next: string[]) => {
    imagesRef.current = next;
    onChangeRef.current(next);
  }, []);

  // Local blob URLs for preview of not-yet-uploaded files
  const blobUrlsRef = useRef<Map<string, string>>(new Map());

  // Cleanup blob URLs on unmount
  useEffect(() => {
    const urls = blobUrlsRef.current;
    return () => {
      for (const url of urls.values()) {
        URL.revokeObjectURL(url);
      }
      urls.clear();
    };
  }, []);

  const createBlobUrl = useCallback((file: File): string => {
    const url = URL.createObjectURL(file);
    blobUrlsRef.current.set(file.name, url);
    return url;
  }, []);

  const saveData = useSaveData();

  const getImageUrl = useCallback(
    (name: string): string | null => {
      const blobUrl = blobUrlsRef.current.get(name);
      if (blobUrl) return blobUrl;
      if (!adFile) return null;
      return `/api/images/file?file=${encodeURIComponent(adFile)}&name=${encodeURIComponent(name)}`;
    },
    [adFile],
  );

  const handleRemove = useCallback(
    async (index: number) => {
      const current = imagesRef.current;
      const name = current[index];
      if (isEdit && adFile) {
        try {
          await api.delete(`/api/images/delete?file=${encodeURIComponent(adFile)}&name=${encodeURIComponent(name)}`);
        } catch { /* Continue with local removal */ }
      }
      const blobUrl = blobUrlsRef.current.get(name);
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
        blobUrlsRef.current.delete(name);
      }
      if (pendingFilesRef) {
        pendingFilesRef.current = pendingFilesRef.current.filter((f) => f.name !== name);
      }
      const next = [...current];
      next.splice(index, 1);
      updateImages(next);
    },
    [isEdit, adFile, pendingFilesRef, updateImages],
  );

  // Rename files with duplicate names by appending _2, _3, etc.
  const deduplicateFiles = useCallback(
    (files: File[]): File[] => {
      const existing = new Set(imagesRef.current);
      const result: File[] = [];
      for (const file of files) {
        const ext = file.name.includes('.') ? file.name.slice(file.name.lastIndexOf('.')) : '';
        const base = file.name.slice(0, file.name.length - ext.length).replace(/[^a-zA-Z0-9._-]/g, '');
        let name = `${base}${ext}`;
        let counter = 2;
        while (existing.has(name)) {
          name = `${base}_${counter}${ext}`;
          counter++;
        }
        existing.add(name);
        if (name !== file.name) {
          result.push(new File([file], name, { type: file.type }));
        } else {
          result.push(file);
        }
      }
      return result;
    },
    [],
  );

  // Normalize first (HEIC/WebP/oversize → JPEG, sequential), then apply format + cap limits to the
  // normalized output. Problems of single files come back as one toast; progress shows in the upload card.
  const prepareFiles = useCallback(
    async (files: File[]): Promise<{ toAdd: File[]; capExceeded: boolean }> => {
      const total = files.length;
      setPreparing({ done: 0, total });
      try {
        const { toAdd, capExceeded, messages } = await prepareImageBatch(
          files,
          imagesRef.current.length,
          (done, all) => setPreparing({ done, total: all }),
        );
        if (messages.length > 0) toast('error', messages.join(' · '));
        return { toAdd, capExceeded };
      } finally {
        setPreparing(null);
      }
    },
    [toast],
  );

  // Every batch (drop, picker, paste, AI hand-off) runs through one queue: two batches never decode in
  // parallel, the per-ad cap sees up-to-date state, and the parent learns while photos are still in flight
  // (it must not save the ad before they arrived).
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const queuedRef = useRef(0);
  const onBusyChangeRef = useRef(onBusyChange);
  onBusyChangeRef.current = onBusyChange;
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const runQueued = useCallback((task: () => Promise<void>): Promise<void> => {
    if (queuedRef.current++ === 0) onBusyChangeRef.current?.(true);
    const run = queueRef.current.then(task).finally(() => {
      if (--queuedRef.current === 0) onBusyChangeRef.current?.(false);
    });
    queueRef.current = run.catch(() => undefined);
    return run;
  }, []);

  const processUpload = useCallback(
    async (files: File[]) => {
      if (!files.length) return;

      const { toAdd, capExceeded } = await prepareFiles(files);
      // Left the page meanwhile: do not create blob URLs nobody will revoke.
      if (!mountedRef.current) return;
      if (capExceeded) toast('error', adImageCapMessage());
      if (!toAdd.length) return;
      const uniqueFiles = deduplicateFiles(toAdd);

      if (isEdit && adFile) {
        setUploading(true);
        const url = `/api/images/upload?file=${encodeURIComponent(adFile)}`;
        let latestImages = imagesRef.current;
        try {
          for (const file of uniqueFiles) {
            const formData = new FormData();
            formData.append('files', file);
            const result = await api.upload<{ uploaded: string[]; rejected: { name: string; reason: string }[]; images: string[] }>(url, formData);
            for (const r of result.rejected ?? []) {
              toast('error', `${r.name}: ${r.reason}`);
            }
            latestImages = result.images;
          }
          updateImages(latestImages);
        } catch {
          for (const file of uniqueFiles) {
            if (!latestImages.includes(file.name)) {
              createBlobUrl(file);
              latestImages = [...latestImages, file.name];
            }
          }
          updateImages(latestImages);
        } finally {
          setUploading(false);
        }
      } else {
        for (const file of uniqueFiles) {
          createBlobUrl(file);
        }
        if (pendingFilesRef) {
          pendingFilesRef.current = [...pendingFilesRef.current, ...uniqueFiles];
        }
        updateImages([...imagesRef.current, ...uniqueFiles.map((f) => f.name)]);
      }
    },
    [isEdit, adFile, createBlobUrl, deduplicateFiles, pendingFilesRef, prepareFiles, updateImages, toast],
  );

  const handleUploadFiles = useCallback(
    (files: File[]): Promise<void> => runQueued(() => processUpload(files)),
    [runQueued, processUpload],
  );

  useEffect(() => {
    onDropHandlerReady?.(handleUploadFiles);
  }, [onDropHandlerReady, handleUploadFiles]);

  useEffect(() => {
    if (!initialFiles?.length) return;
    let cancelled = false;
    void runQueued(async () => {
      if (cancelled) return;
      const { toAdd, capExceeded } = await prepareFiles(initialFiles);
      if (cancelled) return;
      // Apply the same per-ad cap as manual uploads (handoff files can push an existing ad over the limit)
      if (capExceeded) toast('error', adImageCapMessage());
      // Same name handling as manual uploads: photo.png + photo.jpg must not end up as one tile.
      // The cancelled flag discards the first run of Strict Mode, so the second one never sees its files.
      const newFiles = deduplicateFiles(toAdd);
      if (newFiles.length === 0) return;
      for (const file of newFiles) createBlobUrl(file);
      if (pendingFilesRef) {
        pendingFilesRef.current = [...pendingFilesRef.current, ...newFiles];
      }
      updateImages([...imagesRef.current, ...newFiles.map((f) => f.name)]);
    });
    return () => { cancelled = true; };
    // Mount-only: pick up staged files from AI generator
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Paste parity with the AI composers: images pasted anywhere in the ad form join the gallery.
  // A paste into a text field that carries text stays with the field: Word, Excel and Numbers add a
  // picture of the copied text next to it.
  useEffect(() => {
    const target: HTMLElement | Document = galleryRef.current?.closest('form') ?? document;
    const onPaste = (e: Event) => {
      const data = (e as ClipboardEvent).clipboardData;
      const { accepted } = filterImageCandidates(Array.from(data?.files ?? []));
      if (accepted.length === 0) return;
      const el = e.target as HTMLElement | null;
      const inTextField = !!el && (el.isContentEditable || el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement);
      // Browsers copying a picture also write <img> HTML, so only plain text decides.
      if (inTextField && data?.getData('text/plain')) return;
      e.preventDefault();
      void handleUploadFiles(accepted);
    };
    target.addEventListener('paste', onPaste);
    return () => target.removeEventListener('paste', onPaste);
  }, [handleUploadFiles]);

  const handleFileSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const input = e.target;
      const files = input.files;
      if (!files) return;
      handleUploadFiles(Array.from(files));
      input.value = '';
    },
    [handleUploadFiles],
  );

  // Upload card and empty grid area. stopPropagation: the grid and the form-level drop zone
  // would otherwise handle the same drop again (one file uploaded 2–3×).
  const handleUploadDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (getDropIntent(dragIndex !== null, e.dataTransfer.files.length) !== 'upload') return;
      handleUploadFiles(Array.from(e.dataTransfer.files));
    },
    [dragIndex, handleUploadFiles],
  );

  // Drag reorder
  const handleDragStart = useCallback((e: React.DragEvent, index: number) => {
    e.dataTransfer.setData(GALLERY_TILE_DRAG_TYPE, String(index));
    setDragIndex(index);
  }, []);
  const handleDragEnd = useCallback(() => { setDragIndex(null); setDragOverIndex(null); }, []);
  const handleDragLeave = useCallback(() => setDragOverIndex(null), []);

  const handleDragOver = useCallback((e: React.DragEvent, targetIndex: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOverIndex(targetIndex);
  }, []);

  // Same move for the HTML5 drop, the touch long-press drop and the move buttons.
  const moveImage = useCallback((from: number, to: number) => {
    const current = imagesRef.current;
    if (from === to || from < 0 || to < 0 || from >= current.length || to >= current.length) return;
    const next = [...current];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    updateImages(next);
    setAnnouncement(`Bild ${from + 1} ist jetzt an Position ${to + 1}`);
  }, [updateImages]);

  const handleMoveButton = useCallback((from: number, to: number) => {
    focusAfterMove.current = { index: to, dir: to < from ? 'left' : 'right' };
    moveImage(from, to);
  }, [moveImage]);

  // The tile remounts at its new position: give the keyboard focus back to the same kind of button there.
  useEffect(() => {
    const target = focusAfterMove.current;
    if (!target) return;
    focusAfterMove.current = null;
    const tile = galleryRef.current?.querySelector(`[data-reorder-index="${target.index}"]`);
    const button = tile?.querySelector<HTMLElement>(`[data-move="${target.dir}"]`) ?? tile?.querySelector<HTMLElement>('[data-move]');
    button?.focus();
  }, [images]);

  const handleDrop = useCallback(
    (e: React.DragEvent, targetIndex: number) => {
      e.preventDefault();
      e.stopPropagation();
      setDragOverIndex(null);
      const intent = getDropIntent(dragIndex !== null, e.dataTransfer.files.length);
      if (intent === 'upload') {
        // External file dropped on an existing image slot
        handleUploadFiles(Array.from(e.dataTransfer.files));
        return;
      }
      if (intent !== 'reorder' || dragIndex === null) return;
      moveImage(dragIndex, targetIndex);
      setDragIndex(null);
    },
    [dragIndex, moveImage, handleUploadFiles],
  );

  const touchReorder = useTouchReorder(images.length, moveImage);
  const tileDrag = useMemo<TileDragHandlers>(
    () => ({ start: handleDragStart, over: handleDragOver, leave: handleDragLeave, drop: handleDrop, end: handleDragEnd }),
    [handleDragStart, handleDragOver, handleDragLeave, handleDrop, handleDragEnd],
  );

  const imageUrls = images
    .map(name => getImageUrl(name))
    .filter((u): u is string => u !== null);

  return (
    <div className={styles.gallery} ref={galleryRef}>
      <label className="formLabel">Bilder</label>
      <div
        className={styles.grid}
        ref={touchReorder.gridRef}
        onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }}
        onDrop={handleUploadDrop}
      >
        {images.map((name, index) => {
          const url = getImageUrl(name);
          return (
            <ImageGalleryTile
              key={`${name}-${index}`}
              name={name}
              index={index}
              count={images.length}
              url={url}
              thumbSrc={url && !blobUrlsRef.current.has(name) && adFile ? thumbUrl(adFile, name, saveData) : url}
              isDragging={dragIndex === index || touchReorder.draggingIndex === index}
              isDragOver={dragOverIndex === index || touchReorder.overIndex === index}
              drag={tileDrag}
              touch={touchReorder.bind(index)}
              onPreview={() => url && setPreviewIndex(imageUrls.indexOf(url))}
              onRemove={() => handleRemove(index)}
              onMove={handleMoveButton}
            />
          );
        })}

        {/* Upload card */}
        <div
          className={styles.uploadCard}
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }}
          onDrop={handleUploadDrop}
        >
          <div className={styles.uploadIcon}>
            {preparing || uploading ? <Spinner size="sm" /> : <UiIcon name="plus" size={28} />}
          </div>
          <div className={styles.uploadText} aria-live="polite">
            {preparing
              ? preparingLabel(preparing)
              : uploading ? 'Wird hochgeladen' : 'Bilder hinzufügen'}
          </div>
        </div>
      </div>
      <div className="srOnly" role="status" aria-live="polite">{announcement}</div>

      {canTakePhoto && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={`touchTarget ${styles.cameraRow}`}
          onClick={() => (cameraSupported() ? setCameraOpen(true) : captureInputRef.current?.click())}
        >
          <UiIcon name="camera" />
          Foto aufnehmen
        </Button>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,.heic,.heif,.webp,.avif,.bmp,.jpg,.jpeg,.png,.gif"
        multiple
        hidden
        onChange={handleFileSelect}
      />
      <input
        ref={captureInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={handleFileSelect}
      />
      <CameraModal open={cameraOpen} onClose={() => setCameraOpen(false)} onDone={(files) => { void handleUploadFiles(files); }} />

      {previewIndex !== null && imageUrls[previewIndex] && (
        <ImagePreview
          src={imageUrls[previewIndex]}
          images={imageUrls}
          initialIndex={previewIndex}
          onClose={() => setPreviewIndex(null)}
        />
      )}
    </div>
  );
}
