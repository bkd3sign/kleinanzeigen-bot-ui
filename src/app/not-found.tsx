'use client';

import { useRouter } from 'next/navigation';
import { BrandMark, Button } from '@/components/ui';
import styles from './(auth)/auth.module.scss';

export default function NotFound() {
  const router = useRouter();

  return (
    <div className={styles.authPage}>
      <div className={styles.authCard}>
        <BrandMark size="md" className={styles.authLogo} />
        <span className={styles.authEyebrow}><span className={styles.authEyebrowDot} />404</span>
        <h2 className={styles.authTitle}>Seite nicht gefunden</h2>
        <p className={styles.authMessage}>Diese Seite gibt es nicht oder nicht mehr.</p>
        <Button variant="primary" className={styles.authSubmitBtn} onClick={() => router.push('/ads')}>
          Zu den Anzeigen
        </Button>
      </div>
    </div>
  );
}
