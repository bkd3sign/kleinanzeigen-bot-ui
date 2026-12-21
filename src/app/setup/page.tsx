'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/hooks/useAuth';
import { api } from '@/lib/api/client';
import { useToast, ChoiceList, ChoiceItem, UiIcon } from '@/components/ui';
import { BrandMark, Button, Input } from '@/components/ui';
import { PlzLocationPicker } from '@/components/shared/PlzLocationPicker';
import type { AuthResponse } from '@/types/auth';
import styles from './setup.module.scss';

interface SetupFormData {
  username: string;
  password: string;
  contact_name: string;
  contact_zipcode: string;
  contact_location: string;
  openrouter_api_key: string;
}

const TOTAL_STEPS = 4;

export default function SetupPage() {
  const { login } = useAuth();
  const router = useRouter();
  const { toast } = useToast();
  const [step, setStep] = useState(0);

  // Redirect if setup already completed (owner exists)
  useEffect(() => {
    fetch('/api/system/health')
      .then((r) => r.json())
      .then((data) => { if (!data.setup_required) router.replace('/'); })
      .catch(() => {});
  }, [router]);
  const [error, setError] = useState<string | null>(null);
  // Validation hints sit under their field (the Input error style); `error` stays for API failures of the last step.
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<'username' | 'password' | 'contact_name', string>>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formData, setFormData] = useState<SetupFormData>({
    username: '',
    password: '',
    contact_name: '',
    contact_zipcode: '',
    contact_location: '',
    openrouter_api_key: '',
  });

  const updateField = useCallback((field: keyof SetupFormData, value: string) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  }, []);

  const clearFieldError = useCallback((field: 'username' | 'password' | 'contact_name') => {
    setFieldErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
  }, []);

   const handleNext = useCallback(async () => {
     setError(null);
    setFieldErrors({});
 
     if (step === 1) {
       if (!formData.username || !formData.password) {
        setFieldErrors({
          username: formData.username ? undefined : 'Bitte E-Mail-Adresse eingeben',
          password: formData.password ? undefined : 'Bitte Passwort eingeben',
        });
         return;
       }
       if (formData.password.length < 8) {
        setFieldErrors({ password: 'Passwort muss mindestens 8 Zeichen lang sein' });
         return;
       }
     }
 
     if (step === 2) {
       if (!formData.contact_name.trim()) {
        setFieldErrors({ contact_name: 'Bitte gib deinen Namen ein' });
         return;
       }
     }



    if (step === 3) {
      // Submit setup
      setIsSubmitting(true);
      try {
        const payload = {
          ...formData,
          email: formData.username,
          web_password: formData.password,
        };
        const result = await api.post<AuthResponse & { token: string }>('/api/system/setup', payload);
        if (result.token) {
          login(result.token, result.user);
        }
        localStorage.setItem('welcomeConfetti', '1');
        setStep(4);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Einrichtung fehlgeschlagen');
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    setStep((prev) => prev + 1);
  }, [step, formData, login]);

  return (
    <div className={styles.setupWizard}>
      <div className={styles.setupWizardCard}>
        {step === 0 && <WelcomeStep onStart={() => setStep(1)} />}

        {step >= 1 && step <= 3 && (
          <>
            <StepIndicator current={step} total={TOTAL_STEPS - 1} />

            <div className={styles.setupWizardBody}>
              {error && <div className={styles.setupWizardError}>{error}</div>}

              {step === 1 && (
                <>
                  <h2 className={styles.setupWizardTitle}>Kleinanzeigen Login</h2>
                  <p className={styles.setupWizardDesc}>
                    Gib deine Kleinanzeigen-Zugangsdaten ein. Diese dienen gleichzeitig als Login für die Web-Oberfläche.
                  </p>
                  <Input
                    label="E-Mail-Adresse"
                    type="email"
                    placeholder="deine@email.de"
                    value={formData.username}
                    error={fieldErrors.username}
                    onChange={(e) => { updateField('username', e.target.value); clearFieldError('username'); }}
                    required
                  />
                  <Input
                    label="Passwort"
                    type="password"
                    placeholder="Dein Kleinanzeigen-Passwort"
                    value={formData.password}
                    error={fieldErrors.password}
                    onChange={(e) => { updateField('password', e.target.value); clearFieldError('password'); }}
                    required
                  />
                </>
              )}

              {step === 2 && (
                <>
                  <h2 className={styles.setupWizardTitle}>Kontaktdaten</h2>
                  <p className={styles.setupWizardDesc}>
                    Diese Daten werden als Standard für neue Anzeigen verwendet.
                  </p>
                  <Input
                    label="Name"
                    placeholder="Dein Name"
                    value={formData.contact_name}
                    error={fieldErrors.contact_name}
                    onChange={(e) => { updateField('contact_name', e.target.value); clearFieldError('contact_name'); }}
                    required
                  />
                  <PlzLocationPicker
                    zipValue={formData.contact_zipcode}
                    locationValue={formData.contact_location}
                    onZipChange={(v) => updateField('contact_zipcode', v)}
                    onLocationChange={(v) => updateField('contact_location', v)}
                  />
                </>
              )}

              {step === 3 && (
                <>
                  <h2 className={styles.setupWizardTitle}>KI-Funktion (optional)</h2>
                  <p className={styles.setupWizardDesc}>
                    Für KI-gestützte Anzeigenerstellung wird ein OpenRouter API-Key benötigt.
                    Kostenlose Modelle verfügbar auf openrouter.ai — kann auch später unter Einstellungen → KI eingetragen werden.
                  </p>
                  <Input
                    label="OpenRouter API-Key"
                    type="password"
                    placeholder="sk-or-... (optional)"
                    value={formData.openrouter_api_key}
                    onChange={(e) => updateField('openrouter_api_key', e.target.value)}
                  />
                </>
              )}
            </div>

            <div className={styles.setupWizardFooter}>
              {step > 1 ? (
                <Button variant="ghost" onClick={() => setStep((prev) => prev - 1)}>
                  Zurück
                </Button>
              ) : (
                <div />
              )}
              <Button
                variant="primary"
                onClick={handleNext}
                loading={isSubmitting}
                disabled={isSubmitting}
              >
                {step === 3 ? 'Einrichtung abschließen' : 'Weiter'}
              </Button>
            </div>
          </>
        )}

        {step === 4 && <DoneStep router={router} toast={toast} hasAiKey={!!formData.openrouter_api_key} />}
      </div>
    </div>
  );
}

// -- Sub-components --

function WelcomeStep({ onStart }: { onStart: () => void }) {
  return (
    <div className={styles.setupWizardBody}>
      <div className={styles.setupWizardBrand}>
        <BrandMark size="lg" />
      </div>
      <h1 className={styles.setupWizardTitle}>Willkommen beim Kleinanzeigen Bot UI</h1>
      <p className={styles.setupWizardDesc}>
        In wenigen Schritten richtest du deinen Bot ein. Du brauchst deine
        Kleinanzeigen-Zugangsdaten und optional deine Kontaktdaten für Anzeigen.
      </p>
      <div className={styles.setupWizardCenter}>
        <Button variant="primary" onClick={onStart}>
          Los geht&apos;s
        </Button>
      </div>
    </div>
  );
}

function StepIndicator({ current, total }: { current: number; total: number }) {
  return (
    <div className={styles.setupWizardSteps}>
      {Array.from({ length: total }, (_, i) => (
        <div key={i} className={styles.setupWizardStepGroup}>
          {i > 0 && (
            <div
              className={`${styles.setupWizardStepLine} ${i <= current ? styles.setupWizardStepLineDone : ''}`}
            />
          )}
          <div
            className={`${styles.setupWizardStep} ${
              i === current
                ? styles.setupWizardStepActive
                : i < current
                  ? styles.setupWizardStepDone
                  : ''
            }`}
          >
            {i < current ? (
              <UiIcon name="tick" size="xs" strokeWidth={2.5} />
            ) : (
              i + 1
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

interface DoneStepProps {
  router: ReturnType<typeof useRouter>;
  toast: (type: 'success' | 'error' | 'info', message: string) => void;
  hasAiKey: boolean;
}

function DoneStep({ router, toast, hasAiKey }: DoneStepProps) {
  // Show confetti on mount — user just completed setup
  const handleDownload = useCallback(async () => {
    try {
      await api.post('/api/bot/download', { ads: 'all' });
      toast('success', 'Download gestartet');
      router.push('/logs');
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Download fehlgeschlagen');
    }
  }, [router, toast]);

  return (
    <>
    <div className={styles.setupWizardBody}>
      <div className={styles.setupWizardSuccess}>
        <UiIcon name="checkCircle" size="4xl" stroke="var(--green)" />
      </div>
      <h2 className={styles.setupWizardTitle}>Einrichtung abgeschlossen!</h2>
      <p className={styles.setupWizardDesc}>
        Dein Kleinanzeigen Bot UI ist einsatzbereit. Was möchtest du als Erstes tun?
      </p>

      <ChoiceList>
        {hasAiKey && (
          <ChoiceItem
            icon={<UiIcon name="boltPath" size="xl" />}
            title="Mit KI erstellen"
            description="Erstelle deine erste Anzeige mit KI-Unterstützung"
            onClick={() => router.push('/ads/ai')}
          />
        )}

        <ChoiceItem
          icon={<UiIcon name="downloadPaths" size="xl" />}
          title="Anzeigen herunterladen"
          description="Importiere deine bestehenden Kleinanzeigen"
          onClick={handleDownload}
        />

        <ChoiceItem
          icon={<UiIcon name="edit" size="xl" />}
          title="Manuell erstellen"
          description="Erstelle eine Anzeige mit dem Formular"
          onClick={() => router.push('/ads/new')}
        />
      </ChoiceList>
    </div>
    </>
  );
}
