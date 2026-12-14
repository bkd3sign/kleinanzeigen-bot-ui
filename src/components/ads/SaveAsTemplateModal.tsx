'use client';

import { useState, useCallback, useEffect } from 'react';
import { Input } from '@/components/ui/Input/Input';
import { Textarea } from '@/components/ui/Textarea/Textarea';
import { Button } from '@/components/ui/Button/Button';
import { Modal, ModalText, ModalStack, ModalSectionLabel, PageLoader, Toggle, UiIcon, useToast } from '@/components/ui';
import { api } from '@/lib/api/client';
import { encodeAdFilePath } from '@/lib/ads/paths';
import { stripBotManagedFields } from '@/lib/ads/bot-managed-fields';
import type { Ad } from '@/types/ad';
import styles from './SaveAsTemplateModal.module.scss';

// Fields that can be locked in a template
const LOCKABLE_FIELDS: { key: string; label: string }[] = [
  { key: 'category', label: 'Kategorie' },
  { key: 'price_type', label: 'Preistyp' },
  { key: 'shipping_type', label: 'Versandart' },
  { key: 'type', label: 'Angebotstyp' },
  { key: 'contact', label: 'Kontaktdaten' },
  { key: 'republication_interval', label: 'Republizierungsintervall' },
  { key: 'description_prefix', label: 'Beschreibungs-Prefix' },
  { key: 'description_suffix', label: 'Beschreibungs-Suffix' },
];

interface SaveAsTemplateModalProps {
  open: boolean;
  onClose: () => void;
  adFile: string;
  adTitle: string;
}

export function SaveAsTemplateModal({ open, onClose, adFile, adTitle }: SaveAsTemplateModalProps) {
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [lockedFields, setLockedFields] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [adData, setAdData] = useState<Record<string, unknown> | null>(null);

  // Pre-fill name from ad title and fetch full ad data
  useEffect(() => {
    if (!open) return;
    setName(adTitle.slice(0, 40));
    setDescription('');
    setLockedFields(new Set());
    setAdData(null);

    setLoading(true);
    const encFile = encodeAdFilePath(adFile);
    api.get<Ad>(`/api/ads/by-file/${encFile}`)
      .then((data) => {
        setAdData(stripBotManagedFields(data));
      })
      .catch(() => {
        toast('error', 'Anzeigendaten konnten nicht geladen werden');
        onClose();
      })
      .finally(() => setLoading(false));
  }, [open, adFile, adTitle, toast, onClose]);

  const toggleField = useCallback((field: string) => {
    setLockedFields((prev) => {
      const next = new Set(prev);
      if (next.has(field)) next.delete(field);
      else next.add(field);
      return next;
    });
  }, []);

  const handleSave = useCallback(async () => {
    if (!name.trim() || !adData) return;

    setSaving(true);
    try {
      const result = await api.post<{ skipped_images?: string[] }>('/api/templates', {
        name: name.trim(),
        description: description.trim(),
        locked_fields: Array.from(lockedFields),
        ad_data: { ...adData, _source_ad_file: adFile },
      });
      const saved = `Vorlage „${name.trim()}“ gespeichert`;
      const skipped = result.skipped_images ?? [];
      if (skipped.length === 0) {
        toast('success', saved);
      } else {
        const count = skipped.length === 1 ? '1 Bild konnte' : `${skipped.length} Bilder konnten`;
        toast('info', `${saved} – ${count} nicht übernommen werden: ${skipped.join(', ')}`);
      }
      onClose();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Fehler beim Speichern';
      toast('error', message);
    } finally {
      setSaving(false);
    }
  }, [name, description, lockedFields, adData, toast, onClose, adFile]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Als Vorlage speichern"
      description="Diese Anzeige als wiederverwendbare Vorlage sichern."
      icon={
        <UiIcon name="file" size={null} />
      }
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={saving}>
            Abbrechen
          </Button>
          <Button variant="warning" size="sm" onClick={handleSave} disabled={saving || loading || !name.trim()}>
            {saving ? 'Speichern…' : 'Vorlage speichern'}
          </Button>
        </>
      }
    >
      {loading ? (
        <PageLoader />
      ) : (
        <ModalStack>
          <Input
            label="Vorlagenname"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name der Vorlage"
            required
            autoFocus
          />

          <Textarea
            label="Beschreibung"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Optionale Beschreibung der Vorlage"
            rows={3}
          />

          <div>
            <ModalSectionLabel>Felder sperren</ModalSectionLabel>
            <ModalText>
              Gesperrte Felder können beim Erstellen aus dieser Vorlage nicht geändert werden.
            </ModalText>
            <div className={styles.toggleGrid}>
              {LOCKABLE_FIELDS.map(({ key, label }) => (
                <Toggle
                  key={key}
                  label={label}
                  checked={lockedFields.has(key)}
                  onChange={() => toggleField(key)}
                />
              ))}
            </div>
          </div>
        </ModalStack>
      )}
    </Modal>
  );
}
