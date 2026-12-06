'use client';

import { useAuth } from '@/hooks/useAuth';
import { UserList } from '@/components/admin/UserList';
import { InviteManager } from '@/components/admin/InviteManager';
import { NoAccessState } from '@/components/shared/NoAccessState';
import { PageContainer } from '@/components/ui';

export default function AdminPage() {
  const { user } = useAuth();

  if (user?.role !== 'admin') {
    return <NoAccessState message="Diese Seite ist nur für Administratoren zugänglich." />;
  }

  return (
    <PageContainer width="subpage">
      <InviteManager>
        <UserList />
      </InviteManager>
    </PageContainer>
  );
}
