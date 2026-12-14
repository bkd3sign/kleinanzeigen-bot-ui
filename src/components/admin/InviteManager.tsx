'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '@/lib/api/client';
import { useSort } from '@/hooks/useSort';
import { formatDay } from '@/lib/format-date';
import { copyText } from '@/lib/clipboard';
import { Button, DropdownMenu, Input, PageAction, PageHeader, PageSections, ShowMoreList, TableActions, TableCard, TableEmpty, Td, Th, Tr, UiIcon, useToast } from '@/components/ui';
import type { DropdownMenuItem } from '@/components/ui';
import type { Invite } from '@/types/auth';
import { AdminTable } from './AdminTableCols';
import styles from './InviteManager.module.scss';

type InviteSortKey = 'created' | 'expires';

function compareInvites(a: Invite, b: Invite, key: InviteSortKey): number {
  if (key === 'created') return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
  return new Date(a.expires_at).getTime() - new Date(b.expires_at).getTime();
}

/** Admin page head (invite actions) plus the page's sections; `children` = further sections (user table). */
export function InviteManager({ children }: { children?: ReactNode }) {
  const [invites, setInvites] = useState<Invite[]>([]);
  const [showInvites, setShowInvites] = useState(false);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const { toast } = useToast();

  const loadInvites = useCallback(async () => {
    try {
      const data = await api.get<{ invites: Invite[] }>('/api/admin/invites');
      setInvites(data.invites ?? []);
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    loadInvites();
  }, [loadInvites]);

  const handleCreate = useCallback(async () => {
    setCreating(true);
    try {
      const result = await api.post<{ token: string }>('/api/admin/invites');
      const url = `${window.location.origin}/register?token=${result.token}`;
      setInviteUrl(url);
      loadInvites();
    } catch {
      // Error handled by toast
    } finally {
      setCreating(false);
    }
  }, [loadInvites]);

  const handleCopy = useCallback(async () => {
    if (!inviteUrl) return;
    if (await copyText(inviteUrl)) toast('success', 'Link kopiert');
    else toast('error', `Link konnte nicht kopiert werden – Link: ${inviteUrl}`);
  }, [inviteUrl, toast]);

  const handleRevoke = useCallback(
    async (tokenHash: string) => {
      try {
        await api.delete(`/api/admin/invites/${tokenHash}`);
        toast('success', 'Einladung widerrufen');
        loadInvites();
      } catch {
        // Error handled by toast
      }
    },
    [loadInvites, toast],
  );

  const { sorted: sortedInvites, handleSort, sortIcon } = useSort<Invite, InviteSortKey>(invites, 'expires', compareInvites);

  return (
    <>
      <PageHeader
        eyebrow="Verwaltung"
        title="Benutzer"
        subtitle="Verwalte die Benutzer und ihre Workspaces"
        actions={
          <div className={styles.headerActions}>
            <PageAction
              aria-pressed={showInvites}
              onClick={() => {
                setShowInvites(!showInvites);
                if (!showInvites) loadInvites();
              }}
            >
              <UiIcon name="mail" />
              Einladungen
            </PageAction>
            <PageAction primary onClick={handleCreate} loading={creating}>
              <UiIcon name="plus" />
              Benutzer einladen
            </PageAction>
          </div>
        }
      />
      <PageSections>

      {/* Invite link result */}
      {inviteUrl && (
        <div className={styles.inviteResult}>
          <div className={styles.inviteLabel}>
            Einladungslink erstellt (gültig für 7 Tage) — dieser Link wird nur einmal angezeigt:
          </div>
          <div className={styles.inviteLinkRow}>
            <div className={styles.inviteLinkField}>
              <Input
                flush
                readOnly
                aria-label="Einladungslink"
                className={styles.inviteLinkInput}
                value={inviteUrl}
                onClick={(e) => (e.target as HTMLInputElement).select()}
              />
            </div>
            <Button variant="outline" size="sm" onClick={handleCopy}>
              Kopieren
            </Button>
          </div>
        </div>
      )}

      {/* Active invites list */}
      {showInvites && (
        <div className={styles.inviteArea}>
          {invites.length === 0 ? (
            <TableCard>
              <TableEmpty>Keine aktiven Einladungen</TableEmpty>
            </TableCard>
          ) : (
            <ShowMoreList items={sortedInvites}>
            {(shown, listId) => (
            <TableCard>
              <AdminTable id={listId}>
                <thead>
                  <tr>
                    <Th>Erstellt von</Th>
                    <Th onSort={() => handleSort('created')} sortIcon={sortIcon('created')}>Erstellt am</Th>
                    <Th onSort={() => handleSort('expires')} sortIcon={sortIcon('expires')}>Gültig bis</Th>
                    <Th actions />
                  </tr>
                </thead>
                <tbody>
                  {shown.map((invite, i) => (
                    <Tr key={invite.token_hash} animateDelay={i * 30}>
                      <Td truncate>
                        {invite.created_by}
                      </Td>
                      <Td truncate>
                        {formatDay(invite.created_at)}
                      </Td>
                      <Td truncate>
                        {formatDay(invite.expires_at)}
                      </Td>
                      <Td actions>
                        <InviteActionMenu onRevoke={() => handleRevoke(invite.token_hash)} />
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </AdminTable>
            </TableCard>
            )}
            </ShowMoreList>
          )}
        </div>
      )}
      {children}
      </PageSections>
    </>
  );
}

function InviteActionMenu({
  onRevoke,
}: {
  onRevoke: () => void;
}) {
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);

  const items: DropdownMenuItem[] = [
    {
      label: 'Widerrufen',
      icon: <UiIcon name="closeCircle" size={14} />,
      onClick: onRevoke,
      danger: true,
    },
  ];

  return (
    <TableActions>
      <Button
        ref={menuBtnRef}
        variant="ghost"
        size="iconSm"
        onClick={(e) => {
          e.stopPropagation();
          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setMenuPos(menuPos ? null : { top: rect.bottom + 4, right: window.innerWidth - rect.right });
        }}
        aria-label="Aktionen"
        title="Aktionen"
      >
        <UiIcon name="more" />
      </Button>
      {menuPos && (
        <DropdownMenu items={items} pos={menuPos} anchorRef={menuBtnRef} onClose={() => setMenuPos(null)} />
      )}
    </TableActions>
  );
}
