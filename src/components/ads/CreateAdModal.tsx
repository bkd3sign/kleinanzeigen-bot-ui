'use client';

import { useCallback, useState } from 'react';
import { useTransitionRouter } from '@/hooks/useTransitionRouter';
import { confirmLeave, rearmLeaveGuard } from '@/lib/navigation/leave-guard';
import { Modal } from '@/components/ui/Modal/Modal';
import { Badge } from '@/components/ui/Badge/Badge';
import { ChoiceList, ChoiceItem, ChoicePrice, ChoiceScroll, ChoiceThumb, Input, UiIcon } from '@/components/ui';
import { useAds } from '@/hooks/useAds';
import { useAiAvailable } from '@/hooks/useAiAvailable';
import { useAuth } from '@/hooks/useAuth';
import { aiKeyHint } from '@/lib/ai/key-hint';
import { adPriceDisplay } from '@/lib/ads/price-display';
import { api } from '@/lib/api/client';
import { adEditHref } from '@/lib/ads/links';
import { useSaveData } from '@/hooks/useSaveData';
import { thumbUrl } from '@/lib/images/thumb-url';
import styles from './CreateAdModal.module.scss';

interface CreateAdModalProps {
  open: boolean;
  onClose: () => void;
}

// Duplicate picker sub-modal
function DuplicatePicker({ onClose }: { onClose: () => void }) {
  const { data } = useAds();
  const router = useTransitionRouter();
  const saveData = useSaveData();
  const [search, setSearch] = useState('');

  const ads = data?.ads ?? [];
  const query = search.toLowerCase();
  const filtered = query
    ? ads.filter((a) => (a.title || '').toLowerCase().includes(query))
    : ads;

  const handleDuplicate = useCallback(
    async (file: string) => {
      // Ask before the copy exists: „Weiterbearbeiten“ must not leave a stray duplicate behind.
      if (!(await confirmLeave())) return;
      try {
        const result = await api.post<{ file: string }>(`/api/ads/duplicate/${file}`);
        onClose();
        router.push(adEditHref(result.file));
      } catch {
        // The request failed (the toast is shown by the api client): the page keeps its input, keep guarding it.
        rearmLeaveGuard();
      }
    },
    [onClose, router],
  );

  return (
    <Modal
      open
      onClose={onClose}
      title="Anzeige zum Duplizieren wählen"
      description="Bestehende Anzeige als Kopie erstellen."
      icon={
        <UiIcon name="copy" size={null} />
      }
    >
      <div className={styles.dupPicker}>
        <Input
          type="text"
          placeholder="Anzeige suchen…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          autoFocus
        />
        <ChoiceScroll>
          <ChoiceList>
            {filtered.slice(0, 30).map((ad) => {
              const isDraft = !ad.id;
              const imgUrl =
                ad.first_image && ad.file
                  ? thumbUrl(ad.file, ad.first_image, saveData)
                  : null;
              return (
                <ChoiceItem
                  key={ad.file}
                  onClick={() => handleDuplicate(ad.file)}
                  media={<ChoiceThumb src={imgUrl} />}
                  title={ad.title || '(Ohne Titel)'}
                  description={ad.category || undefined}
                  trailing={
                    <>
                      {isDraft ? (
                        <Badge variant="muted">Entwurf</Badge>
                      ) : ad.active !== false ? (
                        <Badge variant="success">Aktiv</Badge>
                      ) : (
                        <Badge variant="warning">Inaktiv</Badge>
                      )}
                      <ChoicePrice {...adPriceDisplay(ad)} />
                    </>
                  }
                />
              );
            })}
          </ChoiceList>
          {filtered.length === 0 && (
            <div className={styles.dupEmpty}>Keine Anzeigen gefunden</div>
          )}
        </ChoiceScroll>
      </div>
    </Modal>
  );
}

export function CreateAdModal({ open, onClose }: CreateAdModalProps) {
  const router = useTransitionRouter();
  const { isAiAvailable } = useAiAvailable();
  const { user } = useAuth();
  const [showDupPicker, setShowDupPicker] = useState(false);

  if (showDupPicker) {
    return (
      <DuplicatePicker
        onClose={() => {
          setShowDupPicker(false);
          onClose();
        }}
      />
    );
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Neue Anzeige"
      description="Wähle, wie du deine Anzeige anlegst."
      icon={
        <UiIcon name="plusLines" size={null} />
      }
    >
      <ChoiceList>
        <ChoiceItem
          tone="accent"
          icon={
            <UiIcon name="bolt" size={null} />
          }
          title="Mit KI erstellen"
          description={isAiAvailable ? 'KI füllt alle Felder automatisch aus.' : `KI nicht verfügbar — ${aiKeyHint(user?.role === 'admin')}`}
          onClick={() => { onClose(); router.push('/ads/ai'); }}
          disabled={!isAiAvailable}
        />
        <ChoiceItem
          tone="accent"
          icon={
            <UiIcon name="edit" size={null} />
          }
          title="Leere Anzeige"
          description="Alle Felder selbst ausfüllen."
          onClick={() => { onClose(); router.push('/ads/new'); }}
        />
        <ChoiceItem
          tone="accent"
          icon={
            <UiIcon name="fileText" size={null} />
          }
          title="Aus Vorlage"
          description="Gespeicherte Vorlage als Basis nutzen."
          onClick={() => { onClose(); router.push('/templates'); }}
        />
        <ChoiceItem
          tone="accent"
          icon={
            <UiIcon name="copy" size={null} />
          }
          title="Anzeige duplizieren"
          description="Bestehende Anzeige als Kopie erstellen."
          onClick={() => setShowDupPicker(true)}
        />
      </ChoiceList>
    </Modal>
  );
}
