'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { FormProvider, useForm, type DefaultValues } from 'react-hook-form';
import { AdMenuIcon, AD_MENU_ICONS } from '@/components/ads/adMenuIcons';
import { AdvancedSection } from '@/components/ads/AdForm/AdvancedSection';
import { DetailsSection } from '@/components/ads/AdForm/DetailsSection';
import { LocationContactSection } from '@/components/ads/AdForm/LocationContactSection';
import { PriceReductionSection } from '@/components/ads/AdForm/PriceReductionSection';
import { CameraModal } from '@/components/ads/CameraModal/CameraModal';
import { ActionDock, Button, DockLabel, Notice, UiIcon, PageLoader, Spinner, TileRemoveButton, showConfirm, useToast } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import { useCatalogStatus } from '@/hooks/useCatalogStatus';
import { loadedCatalog } from '@/lib/ads/category-attributes-client';
import { draftFieldsFromForm } from '@/lib/ads/offline-draft-fields';
import { publishGaps } from '@/lib/ads/offline-draft-gaps';
import { adImageCapMessage, MAX_AD_IMAGES } from '@/lib/images/formats';
import { makeThumbnail } from '@/lib/images/normalize-client';
import { preparingLabel, prepareImageBatch } from '@/lib/images/prepare';
import {
  PWA_USER_KEY,
  deleteDraft,
  draftBytes,
  listDrafts,
  requestDraftSync,
  saveDraft,
  type OfflineDraft,
} from '@/lib/pwa/draft-store';
import { useDeviceInstall } from '@/lib/pwa/install-prompt';
import { ensurePersistentStorage, hasRoomFor } from '@/lib/pwa/storage';
import { formatDayMonthTime } from '@/lib/format-date';
import type { AdCreateInput, AdFormValues } from '@/validation/schemas';
import styles from './page.module.scss';

const TITLE_MIN = 3;
const IOS_HINT = 'Safari kann Offline-Entwürfe nach etwa 7 Tagen ohne Nutzung löschen – für sichere Entwürfe die App installieren (Teilen → Zum Home-Bildschirm).';

/** The new-ad form's defaults without the config: contact, interval and affixes stay unset, so adopting never overrides the config. */
const FORM_DEFAULTS: DefaultValues<AdFormValues> = {
  active: true,
  type: 'OFFER',
  price_type: 'NEGOTIABLE',
  shipping_type: 'SHIPPING',
  sell_directly: false,
  images: [],
  shipping_options: [],
  special_attributes: {},
  description_prefix: '',
  description_suffix: '',
};

interface Photo {
  key: number;
  file: File;
  thumb: string | null;
}

function Counter({ value, max }: { value: number; max: number }) {
  return <span className={styles.counter}>{`${value}/${max}`}</span>;
}

function stateLabel(draft: OfflineDraft): string {
  if (draft.state === 'uploading') return 'Wird hochgeladen';
  if (draft.state === 'failed') return draft.error ? `Fehlgeschlagen: ${draft.error}` : 'Fehlgeschlagen';
  return 'Wartet auf Internet';
}

/**
 * Works without the server: the app worker serves this page from its cache, the draft and its photos stay in IndexedDB on
 * the device until they are uploaded. The fields are the new-ad form's own sections; what needs the server (AI and
 * Kleinanzeigen suggestions, price comparison, fees, photo upload) is not part of it.
 */
export default function OfflineDraftPage() {
  const { toast } = useToast();
  const device = useDeviceInstall();
  const { user, isLoading: authLoading } = useAuth();
  const [storedOwner, setStoredOwner] = useState<string | null | undefined>(undefined);
  // The signed-in user wins; offline (or before the session restored) the last user of this device counts.
  const ownerId = user?.id ?? (storedOwner === null && authLoading ? undefined : storedOwner);
  const [drafts, setDrafts] = useState<OfflineDraft[]>([]);
  const methods = useForm<AdFormValues, unknown, AdCreateInput>({ defaultValues: FORM_DEFAULTS });
  // Remounts the form sections after a save: their own state (package size, open pickers) starts fresh too.
  const [formKey, setFormKey] = useState(0);
  const categories = useCatalogStatus();
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [progress, setProgress] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const keyRef = useRef(0);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingRef = useRef(0);
  const photosRef = useRef<Photo[]>([]);

  // localStorage only after mount: the first client render must equal the (static) server HTML.
  useEffect(() => {
    setStoredOwner(localStorage.getItem(PWA_USER_KEY));
  }, []);

  useEffect(() => () => {
    for (const photo of photosRef.current) if (photo.thumb) URL.revokeObjectURL(photo.thumb);
  }, []);

  const refresh = useCallback(async (owner: string) => {
    try {
      setDrafts(await listDrafts(owner));
    } catch {
      setDrafts([]);
    }
  }, []);

  useEffect(() => {
    if (ownerId) void refresh(ownerId);
  }, [ownerId, refresh]);

  /** Keeps the ref (read by queued batches) and the rendered list in step at once. */
  const commitPhotos = (next: Photo[]): void => {
    photosRef.current = next;
    setPhotos(next);
  };

  const runBatch = async (files: File[]): Promise<void> => {
    const prepared = await prepareImageBatch(files, photosRef.current.length, (done, total) => setProgress(preparingLabel({ done, total })));
    if (prepared.messages.length > 0) toast('error', prepared.messages.join(' '));
    if (prepared.capExceeded) toast('error', adImageCapMessage());
    const added: Photo[] = [];
    for (const file of prepared.toAdd) {
      let thumb: string | null = null;
      try {
        thumb = await makeThumbnail(file, 160);
      } catch {
        // A missing preview must not drop the photo.
      }
      added.push({ key: keyRef.current++, file, thumb });
    }
    commitPhotos([...photosRef.current, ...added]);
  };

  // One batch at a time (memory on phones); the cap counts what the batches before already added.
  const addFiles = (files: File[]): void => {
    if (files.length === 0) return;
    pendingRef.current += 1;
    setProgress(preparingLabel({ done: 0, total: files.length }));
    queueRef.current = queueRef.current
      .then(() => runBatch(files))
      .catch(() => toast('error', 'Fotos konnten nicht vorbereitet werden'))
      .finally(() => {
        pendingRef.current -= 1;
        if (pendingRef.current === 0) setProgress(null);
      });
  };

  const removePhoto = (photo: Photo): void => {
    if (photo.thumb) URL.revokeObjectURL(photo.thumb);
    commitPhotos(photosRef.current.filter((p) => p.key !== photo.key));
  };

  const onPickFiles = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    addFiles(picked);
  };

  const reset = (): void => {
    for (const photo of photosRef.current) if (photo.thumb) URL.revokeObjectURL(photo.thumb);
    commitPhotos([]);
    methods.reset(FORM_DEFAULTS);
    setFormKey((n) => n + 1);
  };

  const submit = async (): Promise<void> => {
    if (!ownerId || saving || pendingRef.current > 0) return;
    const fields = draftFieldsFromForm(methods.getValues());
    if (fields.title.length === 0 && photos.length === 0) {
      toast('error', 'Gib einen Titel ein oder füge mindestens ein Foto hinzu');
      return;
    }
    if (fields.title.length > 0 && fields.title.length < TITLE_MIN) {
      toast('error', `Der Titel braucht mindestens ${TITLE_MIN} Zeichen`);
      return;
    }
    const images = photos.map((p) => p.file);
    setSaving(true);
    try {
      if (!(await hasRoomFor(draftBytes(images)))) {
        toast('error', 'Auf diesem Gerät ist nicht genug Speicherplatz frei – lösche alte Entwürfe oder nimm weniger Fotos.');
        return;
      }
      await saveDraft({ ownerId, ...fields, images });
      await ensurePersistentStorage();
      void requestDraftSync();
      toast('success', 'Entwurf gespeichert – wird hochgeladen, sobald du online bist');
      reset();
      await refresh(ownerId);
    } catch {
      toast('error', 'Der Entwurf konnte nicht gespeichert werden');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (draft: OfflineDraft): Promise<void> => {
    const name = draft.title || 'Ohne Titel';
    if (!(await showConfirm('Entwurf löschen', `Entwurf „${name}“ von diesem Gerät löschen?`, 'Löschen', 'Abbrechen', undefined, 'dangerSolid'))) return;
    try {
      await deleteDraft(draft.id);
      if (ownerId) await refresh(ownerId);
    } catch {
      toast('error', 'Der Entwurf konnte nicht gelöscht werden');
    }
  };

  // What Kleinanzeigen still needs, from the same checks as the ad form's save; shown as a hint, never blocking.
  const gaps = publishGaps(methods.watch(), loadedCatalog());

  const photoBlock = (
    <div className={styles.photos}>
      <div className={styles.photosHeader}>
        <span className={styles.photosLabel}>Fotos <Counter value={photos.length} max={MAX_AD_IMAGES} /></span>
        <div className={styles.photoActions}>
          <Button variant="outline" size="sm" className="touchTarget" onClick={() => setCameraOpen(true)} disabled={progress !== null || photos.length >= MAX_AD_IMAGES}>Foto aufnehmen</Button>
          <Button variant="outline" size="sm" className="touchTarget" onClick={() => fileInputRef.current?.click()} disabled={progress !== null || photos.length >= MAX_AD_IMAGES}>Aus Galerie</Button>
        </div>
      </div>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className={styles.hiddenInput}
        onChange={onPickFiles}
        data-testid="draft-file-input"
      />
      {progress && <p className={styles.progress} role="status"><Spinner size="sm" /> {progress}</p>}
      {photos.length > 0 && (
        <ul className={styles.thumbs}>
          {photos.map((photo, index) => (
            <li key={photo.key} className={styles.thumb}>
              {photo.thumb
                ? <img src={photo.thumb} alt={`Foto ${index + 1}`} className={styles.thumbImg} />
                : <span className={styles.thumbPlaceholder}>{`Foto ${index + 1}`}</span>}
              <TileRemoveButton onClick={() => removePhoto(photo)} aria-label={`Foto ${index + 1} entfernen`} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <header className={styles.header}>
          <h1 className={styles.title}>Offline-Entwurf</h1>
          {/* eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full page load: this page lives outside the app shell (served by the worker) */}
          <Button variant="primary" size="sm" onClick={() => window.location.assign('/ads')}>Zur App</Button>
        </header>

        {ownerId === undefined && <PageLoader />}

        {ownerId === null && (
          <Notice tone="info">Bitte einmal online anmelden, um Offline-Entwürfe zu nutzen</Notice>
        )}

        {ownerId && (
          <>
            {device.platform === 'ios-safari' && <Notice tone="warning">{IOS_HINT}</Notice>}

            <FormProvider {...methods}>
              <form
                key={formKey}
                className={styles.form}
                onSubmit={(e) => { e.preventDefault(); void submit(); }}
                noValidate
              >
                <DetailsSection offline={{ categories, photos: photoBlock, photoCount: photos.length }} />
                <LocationContactSection defaultCollapsed offline />
                <AdvancedSection />
                <PriceReductionSection />

                {gaps.length > 0 && (
                  <Notice tone="warning" title="Zum Veröffentlichen noch nötig" items={gaps}>
                    Kannst du beim Übernehmen ergänzen.
                  </Notice>
                )}

                <ActionDock status="Bleibt auf diesem Gerät" tone={progress ? 'pending' : 'ok'}>
                  <Button
                    type="submit"
                    variant="darkPrimary"
                    size="sm"
                    loading={saving}
                    disabled={progress !== null}
                    aria-label="Offline speichern"
                    title="Offline speichern"
                  >
                    {!saving && <AdMenuIcon paths={AD_MENU_ICONS.Vorlage} />}
                    <DockLabel>Offline speichern</DockLabel>
                  </Button>
                </ActionDock>
              </form>
            </FormProvider>

            {drafts.length > 0 && (
              <section className={styles.saved} aria-label="Gespeicherte Offline-Entwürfe">
                <h2 className={styles.savedTitle}>Auf diesem Gerät gespeichert</h2>
                <ul className={styles.savedList}>
                  {drafts.map((draft) => (
                    <li key={draft.id} className={styles.savedItem}>
                      <div className={styles.savedText}>
                        <span className={styles.savedName}>{draft.title || 'Ohne Titel'}</span>
                        <span className={styles.savedMeta}>
                          {`${draft.images.length} ${draft.images.length === 1 ? 'Foto' : 'Fotos'} · ${formatDayMonthTime(draft.createdAt)} · ${stateLabel(draft)}`}
                        </span>
                      </div>
                      <Button variant="ghost" size="iconSm" className={styles.savedRemove} onClick={() => { void remove(draft); }} aria-label={`Entwurf „${draft.title || 'Ohne Titel'}“ löschen`}><UiIcon name="close" size={18} /></Button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <CameraModal open={cameraOpen} onClose={() => setCameraOpen(false)} onDone={addFiles} />
          </>
        )}
      </div>
    </main>
  );
}
