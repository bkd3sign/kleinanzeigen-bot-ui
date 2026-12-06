import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import type { User } from '@/types/auth';

/** All users of the instance (admin-only route): the admin user list and the log terminal's display names. */
export function useAdminUsers(): { users: User[]; loading: boolean; reload: () => Promise<void> } {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const data = await api.get<{ users: User[] }>('/api/admin/users');
      setUsers(data.users ?? []);
    } catch {
      // The API client shows the error toast; the list stays as it was
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { users, loading, reload };
}
