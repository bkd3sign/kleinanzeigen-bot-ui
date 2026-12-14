'use client';

import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useMessagingStatus, useConversations, useResponderStatus, useSubmitMessagingMfa, usePrepareMessagingMfa, useStartMessaging, useStopMessaging } from '@/hooks/useMessages';
import { useAiAvailable } from '@/hooks/useAiAvailable';
import { useAuth } from '@/hooks/useAuth';
import { aiKeyHint } from '@/lib/ai/key-hint';
import { isResponderActive } from '@/lib/messaging/responderBadge';
import { Spinner, EmptyState, Button, CloseButton, PageContainer, PageHeader, PageLoader, SearchField, Segmented, SegmentButton, UiIcon, useToast } from '@/components/ui';
import { ConversationList } from '@/components/messages/ConversationList';
import { ChatView } from '@/components/messages/ChatView';
import { ResponderLimitActions, ResponderProtectionBanner, describePause } from '@/components/messages/ResponderProtectionBanner';
import { ResponderModePill } from '@/components/messages/ResponderModePill';
import { MfaCodeInput } from '@/components/bot/MfaCodeInput';
import { VncLoginModal } from '@/components/bot/VncLoginModal';
import { useVncLogin } from '@/hooks/useVncLogin';
import { runStateTransition } from '@/lib/pwa/view-transition';
import { useKleinanzeigenLoginReset } from '@/hooks/useKleinanzeigenLoginReset';
import { LOGIN_RESET_BUTTON } from '@/lib/vnc/loop-messages';
import { describeLoginView } from '@/lib/messaging/login-view';
import { MessagesBlockedNotice } from '@/components/messages/MessagesBlockedNotice';
import { readBlocked } from '@/lib/messaging/blocked';
import type { LoginLoopState } from '@/lib/vnc/loop-state';
import styles from '@/components/messages/Messages.module.scss';

const STATUS_MESSAGES: Record<string, string> = {
  starting: 'Browser wird gestartet...',
  logging_in: 'Anmeldung bei Kleinanzeigen...',
  not_started: 'Messaging wird initialisiert...',
};

function MfaView() {
  const mfa = useSubmitMessagingMfa();
  const prepare = usePrepareMessagingMfa();

  const handleSubmit = useCallback(async (code: string) => {
    mfa.mutate(code);
  }, [mfa]);

  const handlePrepare = useCallback(async () => {
    prepare.mutate();
  }, [prepare]);

  return (
    <div className={styles.mfaContainer}>
      <MfaCodeInput
        title="MFA-Code erforderlich"
        description="Kleinanzeigen verlangt einen Bestätigungscode. Bitte hier eingeben."
        onSubmit={handleSubmit}
        onPrepare={handlePrepare}
        submitPending={mfa.isPending}
        preparePending={prepare.isPending}
      />
    </div>
  );
}

function BrowserlessBanner({ botCommand }: { botCommand?: string | null }) {
  return (
    <div className={styles.browserlessBanner}>
      <UiIcon name="info" />
      <span>
        {botCommand
          ? `Bot führt „${botCommand}" aus… Nachrichten werden weiter beantwortet.`
          : 'Bot belegt den Browser. Nachrichten werden weiter beantwortet.'}
      </span>
    </div>
  );
}

interface LoginViewProps {
  failed?: boolean;
  /** The failed session's error text. */
  error?: string;
  /** The last browser login ended in a redirect loop. */
  loginLoop?: LoginLoopState;
}

/** Messages login prompt; follows the browser mode (Unsichtbar / Auto / Immer sichtbar) like bot jobs do. */
function LoginView({ failed = false, error, loginLoop }: LoginViewProps) {
  const start = useStartMessaging();
  const { toast } = useToast();
  const { data: responder } = useResponderStatus();
  // Paused auto-responder: its pause reason is shown in this prompt.
  const pause = responder && isResponderActive(responder.mode) ? describePause(responder) : null;

  // A login in the VNC window is taken over server-side while the window closes; the hook waits for
  // that and refreshes this page (vnc.adopting covers the wait).
  const vnc = useVncLogin();
  const loginReset = useKleinanzeigenLoginReset();
  // The page leaves the login prompt as soon as messaging is connected — also when the window is still
  // open (nothing else would close it and the kiosk would keep the profile). Latest values via ref so the
  // cleanup runs on unmount only, never on ordinary re-renders.
  const closeOnUnmount = useRef({ open: vnc.modalOpen, close: vnc.close });
  closeOnUnmount.current = { open: vnc.modalOpen, close: vnc.close };
  useEffect(() => () => {
    if (closeOnUnmount.current.open) void closeOnUnmount.current.close();
  }, []);

  const handleStart = useCallback(() => {
    start.mutate(undefined, {
      onError: (err) => toast('error', (err as Error).message || 'Anmeldung fehlgeschlagen'),
    });
  }, [start, toast]);

  // Same rule as bot jobs: visible mode always logs in in the visible browser; auto mode switches
  // to it once the invisible login failed, the auto-responder paused for a login, or the last browser
  // login ended in a redirect loop (the invisible login would run into it again on the same profile).
  const autoNeedsHuman = vnc.mode === 'auto' && (failed || pause !== null || !!loginLoop);
  const visibleLogin = vnc.mode === 'visible' || autoNeedsHuman;

  // Reset, then open the login window as a recovery login (like „Chrome öffnen“): it opens at once in its
  // connecting state, closes itself on a detected login and hands the session to messaging.
  const handleResetAndOpen = useCallback(async () => {
    if (await loginReset.reset({ restart: false })) void vnc.start();
  }, [loginReset, vnc]);
  const { title, text, reason } = describeLoginView({ mode: vnc.mode, failed, error, loginLoop, pause });

  if (vnc.adopting) {
    return (
      <div className={styles.statusCenter}>
        <Spinner size="lg" />
        <p className={styles.statusText}>Verbinde mit Kleinanzeigen …</p>
      </div>
    );
  }

  return (
    <div className={styles.statusCenter}>
      <UiIcon name="chat" size={48} strokeWidth={1.5} className={styles.statusIcon} />
      {title && <p className={styles.statusTitle}>{title}</p>}
      <p className={styles.statusText}>{text}</p>
      {reason && <p className={styles.statusReason} role="status">{reason}</p>}
      {visibleLogin ? (
        <>
          {loginLoop === 'stuck' && (
            <Button
              variant="primary"
              className={styles.loginBtn}
              onClick={handleResetAndOpen}
              disabled={loginReset.pending || vnc.busy || vnc.modalOpen}
            >
              {loginReset.pending ? 'Wird zurückgesetzt…' : LOGIN_RESET_BUTTON}
            </Button>
          )}
          {loginLoop === 'stuck' ? (
            <Button variant="secondary" className={styles.loginBtn} onClick={vnc.start} disabled={vnc.busy || vnc.modalOpen}>
              {vnc.busy ? 'Wird gestartet…' : 'Chrome öffnen'}
            </Button>
          ) : (
            <Button variant="primary" className={styles.loginBtn} onClick={vnc.start} disabled={vnc.busy || vnc.modalOpen}>
              {vnc.busy ? 'Wird gestartet…' : 'Chrome öffnen'}
            </Button>
          )}
          {/* Not after a loop: the invisible login runs on the same profile and would loop again. */}
          {autoNeedsHuman && !loginLoop && (
            <Button variant="secondary" className={styles.loginBtn} onClick={handleStart} disabled={start.isPending}>
              {start.isPending ? 'Wird verbunden…' : pause ? 'Automatisch anmelden' : 'Erneut automatisch versuchen'}
            </Button>
          )}
        </>
      ) : (
        <Button variant="primary" className={styles.loginBtn} onClick={handleStart} disabled={start.isPending}>
          {start.isPending ? 'Wird verbunden…' : 'Anmelden'}
        </Button>
      )}
      {(loginLoop === 'recovered' || (loginLoop === 'stuck' && !visibleLogin)) && (
        <Button variant="secondary" className={styles.loginBtn} onClick={() => { void loginReset.reset({ restart: false }); }} disabled={loginReset.pending}>
          {loginReset.pending ? 'Wird zurückgesetzt…' : 'Kleinanzeigen-Login zurücksetzen'}
        </Button>
      )}
      {vnc.modalOpen && <VncLoginModal open={vnc.modalOpen} token={vnc.token} onClose={vnc.close} scaleToFit={vnc.jobRunning} />}
    </div>
  );
}

interface StatusHint {
  /** Replaces the start text, e.g. the running bot command. */
  title: string;
  /** Muted line below it. */
  detail: string;
}

function StatusView({ status, error, hint, cancellable = false }: { status: string; error?: string; hint?: StatusHint; cancellable?: boolean }) {
  const stop = useStopMessaging();

  if (status === 'starting' || status === 'logging_in') {
    return (
      <div className={styles.statusCenter}>
        <Spinner size="lg" />
        {hint ? (
          <>
            <p className={styles.statusTitle}>{hint.title}</p>
            <p className={styles.statusText}>{hint.detail}</p>
          </>
        ) : (
          <p className={styles.statusText}>
            {STATUS_MESSAGES[status] || 'Verbindung wird hergestellt...'}
          </p>
        )}
        {cancellable && (
          <Button
            variant="ghost"
            size="sm"
            loading={stop.isPending}
            onClick={() => stop.mutate()}
            className={styles.cancelStartBtn}
          >
            Abbrechen
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className={styles.statusCenterRow}>
      <EmptyState
        icon={<UiIcon name="warningCircle" size={48} strokeWidth={1.5} />}
        title="Messaging nicht verfügbar"
        message={error || 'Bitte einen Bot-Befehl ausführen um sich einzuloggen.'}
      />
    </div>
  );
}

function AiUpsellBanner() {
  const { isAiAvailable } = useAiAvailable();
  const { user } = useAuth();
  const { data: responder } = useResponderStatus();
  const [dismissed, setDismissed] = useState(false);

  // Don't nag about a missing API key while out-of-office is actively running
  if (isAiAvailable || dismissed || responder?.mode === 'out_of_office') return null;

  return (
    <div className={styles.upsellBanner}>
      <UiIcon name="bolt" className={styles.upsellIcon} />
      <span className={styles.upsellText}>
        KI-Auto-Antwort nicht aktiv — {aiKeyHint(user?.role === 'admin')}
      </span>
      <CloseButton size="sm" onClick={() => setDismissed(true)} aria-label="Ausblenden" />
    </div>
  );
}

function InboxView({ botCommand }: { botCommand?: string | null }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'unread' | 'pending'>('all');
  const [query, setQuery] = useState('');
  const queryClient = useQueryClient();
  const { data, isLoading, error, refetch, isRefetching, fetchNextPage, hasNextPage, isFetchingNextPage } = useConversations(25);
  const { stop: stopLoginWindow } = useVncLogin();
  const blocked = readBlocked(error);
  const { data: responder } = useResponderStatus();
  const listEndRef = useRef<HTMLDivElement>(null);

  // When conversations fail (e.g. session expired), re-check messaging status
  // so MessagesPage returns to LoginView.
  useEffect(() => {
    if (error && !blocked) {
      queryClient.invalidateQueries({ queryKey: ['messaging-status'] });
    }
  }, [error, blocked, queryClient]);

  const pendingConversationIds = useMemo(() => new Set(
    responder?.pendingReplies?.filter(p => p.status === 'pending').map(p => p.conversationId) ?? [],
  ), [responder?.pendingReplies]);

  // Infinite scroll: load more when bottom sentinel is visible
  useEffect(() => {
    if (!listEndRef.current || !hasNextPage) return;
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting && hasNextPage && !isFetchingNextPage) fetchNextPage(); },
      { threshold: 0.1 },
    );
    observer.observe(listEndRef.current);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const handleSelect = useCallback((id: string) => runStateTransition(() => setSelectedId(id), 'forward'), []);
  const handleBack = useCallback(() => runStateTransition(() => setSelectedId(null), 'back'), []);

  if (isLoading) return <PageLoader />;

  // A busy browser or a refusal is no error: the list (if any) stays, the reason shows and the page recovers by itself.
  const blockedNotice = blocked && (
    <MessagesBlockedNotice
      blocked={blocked}
      detail={(error as Error).message}
      onRetry={() => { void refetch(); }}
      retrying={isRefetching}
      onCloseLoginWindow={stopLoginWindow}
      variant={data ? 'inline' : 'page'}
    />
  );

  if (error && (!data || !blocked)) {
    if (blockedNotice) return blockedNotice;
    return (
      <div className={styles.loadError}>
        <EmptyState
          icon={<UiIcon name="warningCircle" size={48} strokeWidth={1.5} />}
          title="Fehler beim Laden"
          message={(error as Error).message}
        />
      </div>
    );
  }

  const conversations = data?.pages.flatMap(p => p.conversations) ?? [];
  const totalConversations = data?.pages[0]?._meta?.numFound ?? 0;
  const unreadLoaded = conversations.filter(c => c.unread).length;
  const pendingLoaded = conversations.filter(c => pendingConversationIds.has(c.id)).length;
  const needle = query.trim().toLowerCase();
  const visible = conversations.filter(c => {
    if (filter === 'unread' && !c.unread) return false;
    if (filter === 'pending' && !pendingConversationIds.has(c.id)) return false;
    if (!needle) return true;
    const contact = c.role === 'Seller' ? c.buyerName : c.sellerName;
    return [contact, c.adTitle, c.textShortTrimmed].some(t => t?.toLowerCase().includes(needle));
  });

  return (
    <div className={styles.workspace}>
      <div className={styles.notices}>
        <AiUpsellBanner />
        <div className={styles.protectionBanner}>
          <ResponderProtectionBanner />
        </div>
        {/* One place for the reason: the notice replaces the banner while a fetch is blocked. */}
        {blockedNotice || (botCommand !== undefined && <BrowserlessBanner botCommand={botCommand} />)}
      </div>

      <div className={`${styles.container} ${selectedId ? styles.containerChatOpen : ''}`}>
      <div className={styles.listPanel}>
        {conversations.length === 0 ? (
          <EmptyState
            icon={<UiIcon name="chat" size={40} strokeWidth={1.5} />}
            title="Keine Nachrichten"
            message="Noch keine Konversationen vorhanden."
          />
        ) : (
          <>
            <div className={styles.listFilters}>
              <div className={styles.listSearchRow}>
                <SearchField
                  className={styles.listSearch}
                  value={query}
                  onChange={setQuery}
                  onClear={() => setQuery('')}
                  placeholder="Nachricht oder Artikel filtern…"
                  aria-label="Konversationen filtern"
                />
                <ResponderModePill className={styles.listModePill} modeOnly />
              </div>
              <Segmented label="Konversationen filtern" size="sm">
                <SegmentButton size="sm" active={filter === 'all'} onClick={() => setFilter('all')}>
                  Alle ({conversations.length})
                </SegmentButton>
                <SegmentButton size="sm" active={filter === 'unread'} onClick={() => setFilter('unread')}>
                  Ungelesen ({unreadLoaded})
                </SegmentButton>
                <SegmentButton size="sm" active={filter === 'pending'} onClick={() => setFilter('pending')} title="Unterhaltungen mit einem KI-Antwortvorschlag, der auf deine Freigabe wartet">
                  KI-Review ({pendingLoaded})
                </SegmentButton>
              </Segmented>
            </div>
            {visible.length === 0 ? (
              <p className={styles.listEmpty}>Keine passenden Konversationen.</p>
            ) : (
              <ConversationList
                conversations={visible}
                selectedId={selectedId}
                pendingConversationIds={pendingConversationIds}
                onSelect={handleSelect}
              />
            )}
            {/* Infinite scroll sentinel + counter */}
            <div ref={listEndRef} className={styles.listEnd}>
              {isFetchingNextPage ? (
                <Spinner size="sm" />
              ) : (
                <span className={styles.listEndText}>
                  {conversations.length} von {totalConversations}
                </span>
              )}
            </div>
          </>
        )}
      </div>

      <div className={styles.chatPanel}>
        {selectedId ? (
          <ChatView conversationId={selectedId} onBack={handleBack} />
        ) : (
          <div className={styles.chatEmpty}>
            <EmptyState
              icon={<UiIcon name="chat" size={48} strokeWidth={1.5} />}
              title="Wähle eine Konversation aus"
            />
          </div>
        )}
      </div>
      </div>
    </div>
  );
}

/** All messaging states share the subpage column with the page head; on desktop the column fills the viewport
 *  height so the inbox card can scroll inside (the phone layout is a fixed overlay and ignores it). */
export default function MessagesPage() {
  return (
    <PageContainer width="wide" className={styles.page}>
      <PageHeader
        eyebrow="Kommunikation"
        title="Nachrichten"
        subtitle="Unterhaltungen mit Interessenten auf Kleinanzeigen, inklusive KI-Antworten und Vorschlägen."
        actions={<ResponderLimitActions />}
      />
      <MessagesContent />
    </PageContainer>
  );
}

function MessagesContent() {
  const { data: status, isLoading } = useMessagingStatus({ view: true });
  const { data: responder } = useResponderStatus();

  if (isLoading || !status) {
    return <LoginView />;
  }

  // No session or failed session — show login button
  if (status.status === 'not_started' || status.status === 'error') {
    return <LoginView failed={status.status === 'error'} error={status.error} loginLoop={status.loginLoop} />;
  }

  // MFA required — global MfaOverlay handles this when KI is active (auto/review),
  // so only show inline MfaView when KI is off
  const kiActive = isResponderActive(responder?.mode);
  if (status.status === 'awaiting_mfa' && !kiActive) {
    return <MfaView />;
  }

  // Browserless mode — bot is running, API calls work only if we had a session before
  if (status.status === 'browserless') {
    if (!status.userId) {
      // No session and no running bot command: nothing will start messaging, so offer the login.
      if (!status.botCommand) return <LoginView failed error={status.error} loginLoop={status.loginLoop} />;
      // Never had a session — can't load conversations without cookies
      return <StatusView status="starting" hint={{ title: `Bot führt „${status.botCommand}“ aus …`, detail: 'Nachrichten starten danach automatisch.' }} />;
    }
    return <InboxView botCommand={status.botCommand} />;
  }

  if (status.status !== 'ready') {
    return <StatusView status={status.status} error={status.error} cancellable />;
  }

  return <InboxView />;
}
