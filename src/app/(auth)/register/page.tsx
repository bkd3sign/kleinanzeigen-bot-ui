'use client';

import { Suspense, useCallback, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useAuth } from '@/hooks/useAuth';
import { api } from '@/lib/api/client';
import { registerSchema, type RegisterInput } from '@/validation/schemas';
import { BrandMark, Button, Input } from '@/components/ui';
import type { AuthResponse } from '@/types/auth';
import styles from '../auth.module.scss';
import { errorStatus } from '../error-status';

export default function RegisterPage() {
  return (
    <Suspense>
      <RegisterForm />
    </Suspense>
  );
}

function RegisterForm() {
  const { login } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const inviteToken = searchParams.get('token') ?? '';
  const [emailTaken, setEmailTaken] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register: registerField,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterInput>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      invite_token: inviteToken,
    },
  });

  const onSubmit = useCallback(
    async (data: RegisterInput) => {
      setEmailTaken(false);
      setFormError(null);
      try {
        const result = await api.post<AuthResponse>('/api/auth/register', data);
        login(result.token, result.user);
        localStorage.setItem('welcomeConfetti', '1');
        setTimeout(() => router.push('/ads'), 300);
      } catch (err) {
        if (errorStatus(err) === 409) setEmailTaken(true);
        else setFormError(err instanceof Error ? err.message : 'Registrierung fehlgeschlagen');
      }
    },
    [login, router],
  );

  // No invite token: show message with link back to login
  if (!inviteToken) {
    return (
      <div className={styles.authPage}>
        <div className={styles.authCard}>
          <BrandMark size="md" className={styles.authLogo} />
          <span className={styles.authEyebrow}><span className={styles.authEyebrowDot} />Einladung</span>
          <h2 className={styles.authTitle}>Registrieren</h2>
          <p className={styles.authMessage}>
            Du benötigst einen Einladungslink, um ein Konto zu erstellen.
          </p>
          <Button variant="primary" className={styles.authSubmitBtn} onClick={() => router.push('/login')}>
            Zur Anmeldung
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.authPage}>
      <div className={styles.authCard}>
        <BrandMark size="md" className={styles.authLogo} />
        <span className={styles.authEyebrow}><span className={styles.authEyebrowDot} />Einladung</span>
        <h2 className={styles.authTitle}>Registrieren</h2>
        {formError && <div className={styles.authError} role="alert">{formError}</div>}

        <form onSubmit={handleSubmit(onSubmit)} className={styles.authForm}>
          <Input
            label="Kleinanzeigen E-Mail"
            type="email"
            placeholder="name@beispiel.de"
            autoComplete="email"
            error={errors.email?.message ?? (emailTaken ? 'Diese E-Mail-Adresse ist bereits registriert.' : undefined)}
            {...registerField('email')}
          />

          <Input
            label="Kleinanzeigen Passwort"
            type="password"
            placeholder="Dein Kleinanzeigen-Passwort"
            autoComplete="new-password"
            error={errors.password?.message}
            {...registerField('password')}
          />

          <input type="hidden" {...registerField('invite_token')} />

          <Button
            type="submit"
            variant="primary"
            loading={isSubmitting}
            disabled={isSubmitting}
            className={styles.authSubmitBtn}
          >
            {isSubmitting ? 'Wird erstellt\u2026' : 'Registrieren'}
          </Button>
        </form>
      </div>
    </div>
  );
}
