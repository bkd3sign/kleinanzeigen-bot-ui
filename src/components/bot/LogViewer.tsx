'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '@/lib/api/client';
import { UiIcon, Button, SearchField, SectionHeading, Segmented, SegmentButton, useToast } from '@/components/ui';
import { LogTerminal } from './LogTerminal';
import { useAdminUsers } from '@/hooks/useAdminUsers';
import styles from './LogViewer.module.scss';

const POLL_INTERVAL_MS = 1000;

export function LogViewer() {
  const { toast } = useToast();
  const [lines, setLines] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const [isLive, setIsLive] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const fullBodyRef = useRef<HTMLDivElement>(null);
  // Workspace e-mail → display name for the line sources („Olga Owner“ instead of owner@example.de); the viewer is
  // admin-only, like the user list it reads. Without names the e-mail stays.
  const { users } = useAdminUsers();
  const userNames = useMemo(
    () => Object.fromEntries(users.filter((u) => u.display_name).map((u) => [u.email, u.display_name])),
    [users],
  );

  const fetchLogs = useCallback(async (silent = false): Promise<void> => {
    try {
      const data = await api.get<{ output?: string; logs?: string }>('/api/logs?lines=200');
      const logText = data.output ?? data.logs ?? '';
      const parsed = typeof logText === 'string' ? logText.split('\n').filter(Boolean) : [];
      setLines(parsed);
      if (!silent && parsed.length === 0) {
        toast('info', 'Keine Logdateien gefunden');
      }
    } catch {
      if (!silent) toast('error', 'Logs konnten nicht geladen werden');
    }
  }, [toast]);

  // Initial load
  useEffect(() => {
    fetchLogs(true);
  }, [fetchLogs]);

  // Live polling
  useEffect(() => {
    if (!isLive) return;
    const id = setInterval(() => fetchLogs(true), POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [isLive, fetchLogs]);

  // Auto-scroll — both inline and fullscreen body
  useEffect(() => {
    if (!autoScroll) return;
    if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    if (fullBodyRef.current) fullBodyRef.current.scrollTop = fullBodyRef.current.scrollHeight;
  }, [lines, autoScroll]);

  // Scroll to bottom when fullscreen opens
  useEffect(() => {
    if (isFullscreen && fullBodyRef.current) {
      fullBodyRef.current.scrollTop = fullBodyRef.current.scrollHeight;
    }
  }, [isFullscreen]);

  // ESC closes fullscreen
  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setIsFullscreen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isFullscreen]);

  const handleScroll = useCallback((ref: React.RefObject<HTMLDivElement | null>) => {
    if (!ref.current) return;
    const { scrollHeight, scrollTop, clientHeight } = ref.current;
    const isAtBottom = scrollHeight - scrollTop - clientHeight < 50;
    if (!isAtBottom && autoScroll) setAutoScroll(false);
  }, [autoScroll]);

  const filteredLines = useMemo(() => {
    if (!search) return lines;
    const q = search.toLowerCase().normalize('NFC');
    return lines.filter((l) => l.toLowerCase().normalize('NFC').includes(q));
  }, [lines, search]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchLogs(false);
    setTimeout(() => setRefreshing(false), 600);
  }, [fetchLogs]);

  const handleToggleLive = useCallback(() => {
    const next = !isLive;
    setIsLive(next);
    if (next) fetchLogs(true);
  }, [isLive, fetchLogs]);

  const handleToggleAutoScroll = useCallback((ref: React.RefObject<HTMLDivElement | null>) => {
    const next = !autoScroll;
    setAutoScroll(next);
    if (next && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [autoScroll]);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(filteredLines.join('\n'));
      toast('success', 'Logs kopiert');
    } catch {
      toast('error', 'Logs konnten nicht kopiert werden');
    }
  }, [filteredLines, toast]);

  // Terminal window: traffic-light bar with „Kopieren“, then the numbered lines
  const terminalWindow = (ref: React.RefObject<HTMLDivElement | null>, fullscreen: boolean) => (
    <LogTerminal
      lines={filteredLines}
      search={search}
      userNames={userNames}
      label="Bot-Log — stdout/stderr"
      emptyText={search ? 'Keine Treffer gefunden' : 'Keine Logs vorhanden'}
      size={fullscreen ? 'fill' : 'page'}
      bodyRef={ref}
      onScroll={() => handleScroll(ref)}
      actions={(
        <Button variant="darkSecondary" size="sm" onClick={handleCopy} title="Angezeigte Zeilen kopieren">
          <UiIcon name="clipboard" size={12} strokeWidth={2} />
          Kopieren
        </Button>
      )}
    />
  );

  const toolbar = (ref: React.RefObject<HTMLDivElement | null>, fullscreen: boolean) => (
    <div className={`${styles.toolbar} ${fullscreen ? styles.toolbarFullscreen : ''}`}>
      <SearchField
        className={styles.searchWrap}
        placeholder="Logs durchsuchen…"
        aria-label="Logs suchen"
        value={search}
        onChange={setSearch}
        onClear={() => setSearch('')}
      />
      <Segmented label="Log-Steuerung" multi>
        <SegmentButton active={autoScroll} onClick={() => handleToggleAutoScroll(ref)}>
          ↓ Auto-Scroll
        </SegmentButton>
        <SegmentButton active={isLive} onClick={handleToggleLive}>
          <span className={`${styles.liveDot} ${isLive ? styles.liveDotOn : ''}`} aria-hidden="true" />
          {isLive ? 'Live' : 'Angehalten'}
        </SegmentButton>
        <SegmentButton active={refreshing} onClick={handleRefresh}>
          ↻ Refresh
        </SegmentButton>
        {fullscreen ? (
          <SegmentButton active={false} onClick={() => setIsFullscreen(false)} title="Schließen" ariaLabel="Schließen">
            <UiIcon name="close" size={14} />
          </SegmentButton>
        ) : (
          <SegmentButton active={false} onClick={() => setIsFullscreen(true)} title="Vollbild" ariaLabel="Vollbild">
            <UiIcon name="maximize" size={14} />
          </SegmentButton>
        )}
      </Segmented>
    </div>
  );

  return (
    <>
      <div className={styles.wrapper}>
        <SectionHeading title="Logs" desc="Echtzeit-Protokoll aller Bot-Aktivitäten." />
        {toolbar(bodyRef, false)}
        {terminalWindow(bodyRef, false)}
      </div>

      {isFullscreen && typeof document !== 'undefined' && createPortal(
        <div className={styles.overlay} role="dialog" aria-modal="true">
          <div className={styles.overlayInner}>
            {toolbar(fullBodyRef, true)}
            <div className={styles.overlayBody}>
              {terminalWindow(fullBodyRef, true)}
            </div>
            <div className={styles.overlayEsc}>ESC zum Schließen</div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
