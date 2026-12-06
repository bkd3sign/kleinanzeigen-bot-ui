'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { api } from '@/lib/api/client';
import { BrandMark, Button, Input, Spinner } from '@/components/ui';
import styles from '../auth.module.scss';

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetPasswordForm />
    </Suspense>
  );
}

function ResetPasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get('token');

  const [validating, setValidating] = useState(true);
  const [valid, setValid] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [confirmError, setConfirmError] = useState('');
  const [formError, setFormError] = useState('');
  const [success, setSuccess] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Validate token on mount
  useEffect(() => {
    if (!token) {
      router.replace('/');
      return;
    }
    api.post<{ valid: boolean }>('/api/auth/validate-reset', { token })
      .then((res) => {
        if (!res.valid) router.replace('/');
        else setValid(true);
      })
      .catch(() => router.replace('/'))
      .finally(() => setValidating(false));
  }, [token, router]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setPasswordError('');
      setConfirmError('');
      setFormError('');

      if (password.length < 6) {
        setPasswordError('Passwort muss mindestens 6 Zeichen lang sein');
        return;
      }

      if (password !== confirmPassword) {
        setConfirmError('Passwörter stimmen nicht überein');
        return;
      }

      setSubmitting(true);
      try {
        await api.post('/api/auth/reset-password', { token, password });
        setSuccess(true);
      } catch (err) {
        setFormError(err instanceof Error ? err.message : 'Passwort konnte nicht zurückgesetzt werden');
      } finally {
        setSubmitting(false);
      }
    },
    [token, password, confirmPassword],
  );

  if (!token || validating || !valid) {
    return (
      <div className={styles.authPage}>
        <Spinner size="lg" />
      </div>
    );
  }

  if (success) {
    return (
      <div className={styles.authPage}>
        <div className={styles.authCard}>
          <BrandMark size="md" className={styles.authLogo} />
          <span className={styles.authEyebrow}><span className={styles.authEyebrowDot} />Passwort</span>
          <h2 className={styles.authTitle}>Passwort geändert</h2>
          <p className={styles.authMessage}>
            Dein Passwort wurde erfolgreich zurückgesetzt.
          </p>
          <Button
            variant="primary"
            className={styles.authSubmitBtn}
            onClick={() => router.push('/login')}
          >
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
        <span className={styles.authEyebrow}><span className={styles.authEyebrowDot} />Passwort</span>
        <h2 className={styles.authTitle}>Neues Passwort</h2>
        {formError && <div className={styles.authError} role="alert">{formError}</div>}

        <form className={styles.authForm} onSubmit={handleSubmit}>
          <Input
            label="Neues Passwort"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Mindestens 6 Zeichen"
            autoComplete="new-password"
            error={passwordError}
            required
            autoFocus
          />

          <Input
            label="Passwort bestätigen"
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Passwort wiederholen"
            autoComplete="new-password"
            error={confirmError}
            required
          />

          <Button
            type="submit"
            variant="primary"
            loading={submitting}
            disabled={submitting}
            className={styles.authSubmitBtn}
          >
            {submitting ? 'Wird gespeichert…' : 'Passwort speichern'}
          </Button>
        </form>
      </div>
    </div>
  );
}
