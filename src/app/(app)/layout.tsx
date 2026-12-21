'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/hooks/useAuth';
import { AppShell } from '@/components/layout/AppShell';
import { PageLoader } from '@/components/ui';
import { MfaOverlay } from '@/components/bot/MfaOverlay';
import { rememberPendingShare } from '@/lib/pwa/share-inbox';
import { useSettingsImport } from '@/hooks/useSettingsImport';

/**
 * App layout: wraps authenticated pages with AppShell (header-only, no sidebar).
 * Redirects to /setup if no users exist, otherwise to /login if unauthenticated.
 */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, token, isLoading } = useAuth();
  const router = useRouter();
  useSettingsImport(!isLoading && !!token);

  useEffect(() => {
    if (!isLoading && !token) {
      // Double-check localStorage — token may have been set by login()
      // but React state hasn't propagated yet
      if (localStorage.getItem('token')) return;

      rememberPendingShare(); // a share link must survive the login redirect
      fetch('/api/system/health')
        .then((r) => r.json())
        .then((data) => {
          router.replace(data.setup_required ? '/setup' : '/login');
        })
        .catch(() => router.replace('/login'));
    }
  }, [isLoading, token, router]);

  if (isLoading) return <PageLoader fullScreen />;

  // Allow render if token exists in state OR localStorage (covers login race condition)
  if (!token && !user && !localStorage.getItem('token')) {
    return null;
  }

  return (
    <AppShell>
      {children}
      <MfaOverlay />
    </AppShell>
  );
}
