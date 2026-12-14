'use client';

import { useCallback, useState } from 'react';
import { Modal, Input, Button, ChoiceList, ChoiceItem, UiIcon, useToast } from '@/components/ui';
import { api } from '@/lib/api/client';
import type { Job } from '@/types/bot';
import { useUnsupportedCommandGuard } from '@/lib/bot/outdated-guard';

interface DownloadModalProps {
  open: boolean;
  onClose: () => void;
}

export function DownloadModal({ open, onClose }: DownloadModalProps) {
  const { toast } = useToast();
  const [showIds, setShowIds] = useState(false);
  const [ids, setIds] = useState('');
  const guard = useUnsupportedCommandGuard();

  const startDownload = useCallback(async (ads: string) => {
    onClose();
    setShowIds(false);
    setIds('');
    try {
      await api.post<Job>('/api/bot/download', { ads });
      toast('success', 'Download gestartet');
    } catch {
      toast('error', 'Fehler beim Starten');
    }
  }, [onClose, toast]);

  const handleIdsSubmit = useCallback(() => {
    const trimmed = ids.trim();
    if (!trimmed) {
      toast('error', 'Bitte IDs eingeben');
      return;
    }
    startDownload(trimmed);
  }, [ids, startDownload, toast]);

  const backupIcon = <UiIcon name="download" size={null} />;

  if (showIds) {
    return (
      <Modal
        open={open}
        onClose={() => { setShowIds(false); onClose(); }}
        title="Live Backup – IDs"
        description="Gib die Anzeigen-IDs ein, die du herunterladen möchtest (kommagetrennt)."
        icon={backupIcon}
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setShowIds(false)}>Zurück</Button>
            <Button variant="primary" size="sm" onClick={handleIdsSubmit}>Backup starten</Button>
          </>
        }
      >
        <Input
          placeholder="z.B. 12345, 67890"
          value={ids}
          onChange={(e) => setIds(e.target.value)}
          autoFocus
        />
      </Modal>
    );
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Live Backup"
      description="Anzeigen von Kleinanzeigen lokal sichern."
      icon={backupIcon}
    >
      <ChoiceList>
        <ChoiceItem
          tone="accent"
          onClick={() => startDownload('new')}
          icon={<UiIcon name="download" size={null} />}
          title="Neue Anzeigen"
          description="Nur Anzeigen herunterladen, die noch nicht lokal vorhanden sind."
        />
        <ChoiceItem
          tone="accent"
          onClick={() => startDownload('all')}
          icon={<UiIcon name="packageOutline" size={null} />}
          title="Alle Anzeigen"
          description="Alle Anzeigen von Kleinanzeigen herunterladen."
        />
        <ChoiceItem
          tone="accent"
          onClick={() => setShowIds(true)}
          icon={<UiIcon name="hash" size={null} />}
          title="Bestimmte IDs"
          description="Nur bestimmte Anzeigen-IDs herunterladen."
        />
        <ChoiceItem
          tone="accent"
          onClick={() => { void guard.feature('download-drafts', 'Entwürfe aus der App').then((ok) => { if (ok) startDownload('drafts'); }); }}
          icon={<UiIcon name="phone" size={null} />}
          title="Entwürfe aus der App"
          description="Online-Entwürfe holen – sie erscheinen über der Anzeigenliste zum Übernehmen."
        />
      </ChoiceList>
    </Modal>
  );
}
