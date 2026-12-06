'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useAuth } from '@/hooks/useAuth';
import { api } from '@/lib/api/client';
import { loginSchema, type LoginFormValues, type LoginInput } from '@/validation/schemas';
import { BrandMark, Button, Checkbox, Input } from '@/components/ui';
import type { AuthResponse } from '@/types/auth';
import { takePendingShare } from '@/lib/pwa/share-inbox';
import { isStandalone } from '@/lib/pwa/install-prompt';
import styles from '../auth.module.scss';
import { errorStatus } from '../error-status';

export default function LoginPage() {
  const { login } = useAuth();
  const router = useRouter();
  const [wrongCredentials, setWrongCredentials] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Redirect to /setup if no users exist yet
  useEffect(() => {
    fetch('/api/system/health')
      .then((r) => r.json())
      .then((data) => { if (data.setup_required) router.replace('/setup'); })
      .catch(() => {});
  }, [router]);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues, unknown, LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { rememberMe: false },
  });

  // Installed app: iOS ends it often, a session cookie would log the user out every time, so „Angemeldet bleiben“
  // is on by default. Set after mount (not in defaultValues) so server and client render the same markup.
  useEffect(() => {
    if (isStandalone()) setValue('rememberMe', true);
  }, [setValue]);

  const onSubmit = useCallback(
    async (data: LoginInput) => {
      setWrongCredentials(false);
      setFormError(null);
      try {
        const result = await api.post<AuthResponse>('/api/auth/login', data);
        login(result.token, result.user);
        // A share that arrived while logged out continues in the editor instead of the list.
        const sharedId = takePendingShare();
        router.push(sharedId ? `/ads/new?shared=${encodeURIComponent(sharedId)}` : '/ads');
      } catch (err) {
        if (errorStatus(err) === 401) setWrongCredentials(true);
        else setFormError(err instanceof Error ? err.message : 'Anmeldung fehlgeschlagen');
      }
    },
    [login, router],
  );

  return (
    <div className={styles.authPage}>
      <div className={styles.authCard}>
        <BrandMark size="md" className={styles.authLogo} />
        <span className={styles.authEyebrow}><span className={styles.authEyebrowDot} />kleinanzeigen-bot</span>
        <h2 className={styles.authTitle}>Anmelden</h2>
        {formError && <div className={styles.authError} role="alert">{formError}</div>}

        <form onSubmit={handleSubmit(onSubmit)} className={styles.authForm}>
          <Input
            label="E-Mail"
            type="email"
            placeholder="name@beispiel.de"
            autoComplete="email"
            error={errors.email?.message}
            invalid={wrongCredentials}
            {...register('email')}
          />

          <Input
            label="Passwort"
            type="password"
            placeholder="Passwort"
            autoComplete="current-password"
            error={errors.password?.message ?? (wrongCredentials ? 'E-Mail oder Passwort ist falsch.' : undefined)}
            {...register('password')}
          />

          <Checkbox label="Angemeldet bleiben" className={styles.authRemember} {...register('rememberMe')} />

          <Button
            type="submit"
            variant="primary"
            loading={isSubmitting}
            disabled={isSubmitting}
            className={styles.authSubmitBtn}
          >
            {isSubmitting ? 'Wird angemeldet…' : 'Anmelden'}
          </Button>
        </form>
      </div>
    </div>
  );
}
