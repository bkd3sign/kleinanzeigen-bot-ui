'use client';

import { useCallback, useRef, useState } from 'react';
import { api } from '@/lib/api/client';
import { copyText } from '@/lib/clipboard';
import { useAuth } from '@/hooks/useAuth';
import { useSort } from '@/hooks/useSort';
import { useAdminUsers } from '@/hooks/useAdminUsers';
import { Badge, Button, DropdownMenu, PageLoader, ShowMoreList, Table, TableActions, TableCard, TableEmpty, Td, Th, Tr, UiIcon, showConfirm, useToast } from '@/components/ui';
import type { DropdownMenuItem } from '@/components/ui';
import type { User } from '@/types/auth';
import { AdminTable } from './AdminTableCols';

type SortKey = 'name' | 'email' | 'role';

function compareUsers(a: User, b: User, key: SortKey): number {
  if (key === 'name') return (a.display_name || a.email).localeCompare(b.display_name || b.email, 'de');
  if (key === 'email') return a.email.localeCompare(b.email, 'de');
  if (key === 'role') return (a.role === 'admin' ? 1 : 0) - (b.role === 'admin' ? 1 : 0);
  return 0;
}

export function UserList() {
  const { users, loading, reload: loadUsers } = useAdminUsers();
  const { toast } = useToast();
  const { user: currentUser } = useAuth();

  const handleRoleChange = useCallback(
    async (userId: string, newRole: 'admin' | 'user') => {
      try {
        await api.put(`/api/admin/users/${userId}`, { role: newRole });
        toast('success', 'Rolle geändert');
        loadUsers();
      } catch {
        // Error handled by toast
      }
    },
    [loadUsers, toast],
  );

  const handleDelete = useCallback(
    async (user: User) => {
      const confirmed = await showConfirm(
        'Benutzer löschen',
        `Soll "${user.display_name || user.email}" wirklich gelöscht werden? Alle Anzeigen und Daten werden entfernt.`,
        'Löschen',
        'Abbrechen',
        undefined,
        'dangerSolid',
      );
      if (confirmed) {
        try {
          await api.delete(`/api/admin/users/${user.id}`);
          toast('success', 'Benutzer gelöscht');
          loadUsers();
        } catch {
          // Error handled by toast
        }
      }
    },
    [loadUsers, toast],
  );

  const handleReset = useCallback(
    async (target: User) => {
      try {
        const result = await api.post<{ token: string }>(`/api/admin/users/${target.id}/reset`);
        const url = `${window.location.origin}/reset-password?token=${result.token}`;
        if (await copyText(url)) toast('success', 'Reset-Link kopiert');
        else toast('error', `Reset-Link konnte nicht kopiert werden – Link: ${url}`);
      } catch (err) {
        toast('error', (err as Error).message);
      }
    },
    [toast],
  );

  const ownerId = users[0]?.id;
  const { sorted: sortedUsers, handleSort, sortIcon } = useSort<User, SortKey>(users, 'name', compareUsers);

  if (loading) return <PageLoader />;

  if (users.length === 0) {
    return <TableEmpty>Keine Benutzer</TableEmpty>;
  }

  return (
    <ShowMoreList items={sortedUsers}>
      {(shown, listId) => (
    <TableCard>
      <AdminTable id={listId}>
        <thead>
          <tr>
            <Th onSort={() => handleSort('name')} sortIcon={sortIcon('name')}>Name</Th>
            <Th hideNarrow onSort={() => handleSort('email')} sortIcon={sortIcon('email')}>E-Mail</Th>
            <Th onSort={() => handleSort('role')} sortIcon={sortIcon('role')}>Rolle</Th>
            <Th actions>Aktion</Th>
          </tr>
        </thead>
        <tbody>
          {shown.map((user, i) => {
            const isOwner = user.id === ownerId;
            const isSelf = user.id === currentUser?.id;
            return (
              <Tr key={user.id} animateDelay={i * 30}>
                <Td strong truncate>
                  {user.display_name || user.email.split('@')[0]}
                </Td>
                <Td hideNarrow truncate>{user.email}</Td>
                <Td truncate>
                  <Badge variant={user.role === 'admin' ? 'success' : 'muted'}>
                    {isOwner ? 'Owner' : user.role === 'admin' ? 'Admin' : 'Benutzer'}
                  </Badge>
                </Td>
                <Td actions>
                  {!isOwner && !isSelf && (
                    <ActionMenu
                      user={user}
                      onRoleChange={handleRoleChange}
                      onDelete={handleDelete}
                      onReset={handleReset}
                    />
                  )}
                </Td>
              </Tr>
            );
          })}
        </tbody>
      </AdminTable>
    </TableCard>
      )}
    </ShowMoreList>
  );
}

// Context menu for user actions
function ActionMenu({
  user,
  onRoleChange,
  onDelete,
  onReset,
}: {
  user: User;
  onRoleChange: (userId: string, role: 'admin' | 'user') => void;
  onDelete: (user: User) => void;
  onReset: (user: User) => void;
}) {
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);

  const items: DropdownMenuItem[] = [
    {
      label: user.role === 'admin' ? 'Zum Benutzer machen' : 'Zum Admin machen',
      icon: <UiIcon name="users" size={14} />,
      onClick: () => onRoleChange(user.id, user.role === 'admin' ? 'user' : 'admin'),
    },
    {
      label: 'Passwort zurücksetzen',
      icon: <UiIcon name="lock" size={14} />,
      onClick: () => onReset(user),
    },
    {
      label: 'Benutzer entfernen',
      icon: <UiIcon name="trash" size={14} />,
      onClick: () => onDelete(user),
      danger: true,
      separator: true,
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
