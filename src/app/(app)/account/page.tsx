'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api/client';
import { useAiAvailable } from '@/hooks/useAiAvailable';
import { useAuth } from '@/hooks/useAuth';
import { aiKeyHint } from '@/lib/ai/key-hint';
import { aprDefaultsError } from '@/lib/ads/apr-defaults';
import { Badge, FieldLabel, Input, Textarea, Select, Toggle, Button, UiIcon, Notice, PageContainer, PageLoader, Section, SectionToolbar, PageHeader, ActionDock, DockLabel, useToast } from '@/components/ui';
import { AdMenuIcon, AD_MENU_ICONS } from '@/components/ads/adMenuIcons';
import { useOpenSections } from '@/hooks/useOpenSections';
import { InfoTip } from '@/components/ads/AdForm/InfoTip';
import { PlzLocationPicker } from '@/components/shared/PlzLocationPicker';
import { ResponderActiveBadge, ResponderProtectionSettings, ResponderStatusLine } from '@/components/messages/ResponderProtectionSettings';
import { confirmResponderMode, responderModeOptions } from '@/components/messages/responderMode';
import { PROTECTION_DEFAULTS } from '@/lib/messaging/protection-options';
import type { ResponderProtection } from '@/types/message';
import { NotificationsSection } from '@/components/settings/NotificationsSection';
import { DeviceAppSection } from '@/components/settings/DeviceAppSection';
import { DangerZoneSection } from '@/components/account/DangerZoneSection';
import { StorageSection } from '@/components/settings/StorageSection';
import styles from '@/styles/settingsForm.module.scss';
import rows from '@/styles/fieldRows.module.scss';

interface ConfigData {
  login?: { username?: string; password?: string };
  ad_defaults?: {
    active?: boolean;
    type?: string;
    price_type?: string;
    shipping_type?: string;
    sell_directly?: boolean;
    contact?: Record<string, string>;
    description_prefix?: string;
    description_suffix?: string;
    republication_interval?: number;
    auto_price_reduction?: Record<string, unknown>;
  };
}

const STRATEGY_OPTIONS = [
  { value: '', label: '– Keine –' },
  { value: 'PERCENTAGE', label: 'Prozentual' },
  { value: 'FIXED', label: 'Fester Betrag' },
];

const TYPE_OPTIONS = [
  { value: 'OFFER', label: 'Angebot' },
  { value: 'WANTED', label: 'Gesuch' },
];

const PRICE_TYPE_OPTIONS = [
  { value: 'FIXED', label: 'Festpreis' },
  { value: 'NEGOTIABLE', label: 'Verhandlungsbasis' },
  { value: 'GIVE_AWAY', label: 'Zu verschenken' },
];

const SHIPPING_TYPE_OPTIONS = [
  { value: 'PICKUP', label: 'Nur Abholung' },
  { value: 'SHIPPING', label: 'Versand' },
  { value: 'NOT_APPLICABLE', label: 'Nicht zutreffend' },
];

const ACCOUNT_SECTIONS = ['login', 'contact', 'prefix', 'apr', 'ai-msg', 'notifications', 'device', 'storage'] as const;

const AI_MSG_MODE_LABELS: Record<string, string> = {
  off: 'Aus',
  out_of_office: 'Abwesenheit',
  review: 'Review',
  auto: 'Auto',
};

export default function AccountPage() {
  const { toast } = useToast();
  const { isAiAvailable } = useAiAvailable();
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [adActive, setAdActive] = useState(true);
  const [adType, setAdType] = useState('OFFER');
  const [priceType, setPriceType] = useState('NEGOTIABLE');
  const [shippingType, setShippingType] = useState('SHIPPING');
  const [sellDirectly, setSellDirectly] = useState(false);
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactStreet, setContactStreet] = useState('');
  const [contactZip, setContactZip] = useState('');
  const [contactLocation, setContactLocation] = useState('');
  const [republication, setRepublication] = useState('7');
  const [descPrefix, setDescPrefix] = useState('');
  const [descSuffix, setDescSuffix] = useState('');
  const [aprEnabled, setAprEnabled] = useState(false);
  const [aprStrategy, setAprStrategy] = useState('');
  const [aprAmount, setAprAmount] = useState('');
  const [aprMinPrice, setAprMinPrice] = useState('');
  const [aprDelayReposts, setAprDelayReposts] = useState('0');
  const [aprDelayDays, setAprDelayDays] = useState('0');
  const [aprOnUpdate, setAprOnUpdate] = useState(false);

  // AI Messaging settings — control how this account's personal bot replies.
  const [aiMsgMode, setAiMsgMode] = useState('off');
  // Last persisted messaging mode — used to detect activation of out-of-office
  const [savedAiMsgMode, setSavedAiMsgMode] = useState('off');
  const [aiMsgPersonality, setAiMsgPersonality] = useState('');
  const [aiMsgRules, setAiMsgRules] = useState('');
  const [aiMsgEscalate, setAiMsgEscalate] = useState('');
  const [aiMsgOooMessage, setAiMsgOooMessage] = useState('');
  const [aiMsgAvailability, setAiMsgAvailability] = useState<Array<{ days: string; from: string; to: string }>>([]);
  const [aiMsgProtection, setAiMsgProtection] = useState<ResponderProtection>(PROTECTION_DEFAULTS);

  const addAvailability = useCallback(() => {
    setAiMsgAvailability(prev => [...prev, { days: 'Werktags', from: '08:00', to: '20:00' }]);
  }, []);

  const updateAvailability = useCallback((index: number, field: string, value: string) => {
    setAiMsgAvailability(prev => prev.map((item, i) => i === index ? { ...item, [field]: value } : item));
  }, []);

  const removeAvailability = useCallback((index: number) => {
    setAiMsgAvailability(prev => prev.filter((_, i) => i !== index));
  }, []);

  const sections = useOpenSections();
  // The danger zone is always rendered: an older binary explains itself through the „Bot veraltet“ modal.
  const sectionIds = useMemo<string[]>(() => [...ACCOUNT_SECTIONS, 'danger'], []);

  useEffect(() => {
    api.get<ConfigData>('/api/system/config')
      .then((data) => {
        const login = data.login ?? {};
        const ad = data.ad_defaults ?? {};
        const contact = ad.contact ?? {};
        const apr = ad.auto_price_reduction ?? {};
        setLoginEmail(login.username ?? '');
        setLoginPassword(login.password ?? '');
        setAdActive(ad.active !== false);
        setAdType((ad.type as string) ?? 'OFFER');
        setPriceType((ad.price_type as string) ?? 'NEGOTIABLE');
        setShippingType((ad.shipping_type as string) ?? 'SHIPPING');
        setSellDirectly(!!(ad.sell_directly));
        setContactName(contact.name ?? '');
        setContactPhone(contact.phone ?? '');
        setContactStreet(contact.street ?? '');
        setContactZip(contact.zipcode ?? '');
        setContactLocation(contact.location ?? '');
        setRepublication(String(ad.republication_interval ?? 7));
        setDescPrefix(ad.description_prefix ?? '');
        setDescSuffix(ad.description_suffix ?? '');
        setAprEnabled(!!(apr.enabled));
        setAprStrategy((apr.strategy as string) ?? '');
        setAprAmount(apr.amount != null ? String(apr.amount) : '');
        setAprMinPrice(apr.min_price != null ? String(apr.min_price) : '');
        setAprDelayReposts(String(apr.delay_reposts ?? 0));
        setAprDelayDays(String(apr.delay_days ?? 0));
        setAprOnUpdate(!!(apr.on_update));
      })
      .catch(() => {})
      .finally(() => setLoading(false));

    // Load AI messaging rules (per-workspace .messaging-rules.yaml)
    api.get<Record<string, unknown>>('/api/messages/responder/config')
      .then((data) => {
        setAiMsgMode((data.mode as string) ?? 'off');
        setSavedAiMsgMode((data.mode as string) ?? 'off');
        setAiMsgPersonality((data.personality as string) ?? '');
        setAiMsgAvailability((data.availability as Array<{ days: string; from: string; to: string }>) ?? []);
        setAiMsgRules((data.rules as string) ?? '');
        setAiMsgEscalate((data.escalate_keywords as string) ?? '');
        // Guard: this value is .trim()'d on save — a non-string from a hand-edited config would crash the form
        setAiMsgOooMessage(typeof data.out_of_office_message === 'string' ? data.out_of_office_message : '');
        if (data.effectiveProtection) setAiMsgProtection(data.effectiveProtection as ResponderProtection);
      })
      .catch(() => {});
  }, []);

  const handleSave = useCallback(async () => {
    const aprError = aprDefaultsError({ enabled: aprEnabled, amount: aprAmount, minPrice: aprMinPrice });
    if (aprError) {
      toast('error', aprError);
      return;
    }
    // Out-of-office needs a message whenever active — not just on activation
    if (aiMsgMode === 'out_of_office' && !aiMsgOooMessage.trim()) {
      toast('error', 'Bitte zuerst eine Abwesenheits-Nachricht eingeben.');
      return;
    }
    // Auto-sending modes (KI Auto, Abwesenheit) ask when newly switching into one
    if (!(await confirmResponderMode(aiMsgMode, savedAiMsgMode))) return;
    setSaving(true);
    try {
      await api.put('/api/system/config', {
        login: { username: loginEmail, password: loginPassword },
        ad_defaults: {
          active: adActive,
          type: adType,
          price_type: priceType,
          shipping_type: shippingType,
          sell_directly: sellDirectly,
          contact: { name: contactName, street: contactStreet, zipcode: contactZip, location: contactLocation, phone: contactPhone },
          republication_interval: parseInt(republication) || 7,
          description_prefix: descPrefix,
          description_suffix: descSuffix,
          auto_price_reduction: {
            enabled: aprEnabled, strategy: aprStrategy || null,
            amount: aprAmount ? parseFloat(aprAmount) : null,
            min_price: aprMinPrice ? parseFloat(aprMinPrice) : null,
            delay_reposts: parseInt(aprDelayReposts) || 0,
            delay_days: parseInt(aprDelayDays) || 0,
            on_update: aprOnUpdate,
          },
        },
      });
      // Save AI messaging config separately (per-workspace responder rules). Critical: this
      // carries mode activation — a swallowed failure would falsely show the mode as saved.
      await api.put('/api/messages/responder/config', {
        mode: aiMsgMode,
        personality: aiMsgPersonality,
        availability: aiMsgAvailability.filter(a => a.from && a.to),
        rules: aiMsgRules,
        escalate_keywords: aiMsgEscalate,
        out_of_office_message: aiMsgOooMessage,
        protection: aiMsgProtection,
      });

      setSavedAiMsgMode(aiMsgMode);
      toast('success', 'Profil gespeichert');
    } catch (err) {
      toast('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  }, [loginEmail, loginPassword, adActive, adType, priceType, shippingType, sellDirectly, contactName, contactPhone, contactStreet, contactZip, contactLocation, republication, descPrefix, descSuffix, aprEnabled, aprStrategy, aprAmount, aprMinPrice, aprDelayReposts, aprDelayDays, aprOnUpdate, aiMsgMode, savedAiMsgMode, aiMsgPersonality, aiMsgRules, aiMsgEscalate, aiMsgAvailability, aiMsgOooMessage, aiMsgProtection, toast]);

  if (loading) {
    return <PageLoader />;
  }

  return (
    <PageContainer width="subpage" className="animFadeIn">
      <PageHeader
        eyebrow="Konto & Profil"
        title="Profil"
        subtitle="Zugangsdaten, Kontaktdaten und Standardwerte für deine Anzeigen."
      />

      <SectionToolbar
        count={sectionIds.length}
        note="Gilt für deinen Workspace"
        onOpenAll={() => sections.setOpen(sectionIds)}
        onCloseAll={() => sections.setOpen([])}
      />
      <div className={styles.form}>
        <Section icon="key" title="Zugangsdaten" desc="Login für kleinanzeigen.de und dieses System." meta={loginEmail ? 'Hinterlegt' : 'Fehlt'} open={sections.isOpen('login')} onToggle={() => sections.toggle('login')}>
          <div className={styles.row}>
            <Input label={<>E-Mail / Benutzername <InfoTip text="Login-E-Mail für kleinanzeigen.de" /></>} value={loginEmail} onChange={(e) => setLoginEmail(e.target.value)} />
            <Input
              label={<>Passwort <InfoTip text="Login-Passwort für kleinanzeigen.de" /></>}
              type="password"
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
              onFocus={() => { if (loginPassword === '••••••••') setLoginPassword(''); }}
              placeholder="Passwort eingeben"
            />
          </div>
        </Section>

        <Section icon="contact" title="Kontaktdaten" desc="Standard-Kontaktdaten für alle Anzeigen." meta={contactName || 'Fehlt'} open={sections.isOpen('contact')} onToggle={() => sections.toggle('contact')}>
          <div className={rows.pair}>
            <Input label={<>Name <InfoTip text="Anzeigename für alle Anzeigen" /></>} value={contactName} onChange={(e) => setContactName(e.target.value)} />
            <Input label={<>Telefon <InfoTip text="Wird in Anzeigen angezeigt (optional)" /></>} value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} />
          </div>
          <div className={rows.pairNarrowFirst}>
            <PlzLocationPicker
              zipValue={contactZip}
              locationValue={contactLocation}
              onZipChange={setContactZip}
              onLocationChange={setContactLocation}
              locationLabel={<>Ort <InfoTip text="Wird von Kleinanzeigen anhand der PLZ bestimmt" /></>}
            />
          </div>
          <Input label="Straße/Nr." value={contactStreet} onChange={(e) => setContactStreet(e.target.value)} placeholder="Optional" />
        </Section>

        <Section icon="document" title="Anzeigen-Inhalte" desc="Standardwerte, Typ, Versand und Beschreibungs-Prefixe für neue Anzeigen." meta={adActive ? 'Aktiv' : 'Inaktiv'} open={sections.isOpen('prefix')} onToggle={() => sections.toggle('prefix')}>
          <Toggle label={<>Anzeigen standardmäßig aktiv <InfoTip text="Neue Anzeigen sind standardmäßig aktiv und werden vom Bot verarbeitet" /></>} checked={adActive} onChange={setAdActive} />
          <div className={rows.trio}>
            <Select label={<>Angebotstyp <InfoTip text="Standard-Typ für neue Anzeigen" /></>} options={TYPE_OPTIONS} value={adType} onChange={(e) => setAdType(e.target.value)} />
            <Select label={<>Preistyp <InfoTip text="Standard-Preistyp für neue Anzeigen" /></>} options={PRICE_TYPE_OPTIONS} value={priceType} onChange={(e) => setPriceType(e.target.value)} />
            <Select label={<>Versandart <InfoTip text="Standard-Versandart für neue Anzeigen" /></>} options={SHIPPING_TYPE_OPTIONS} value={shippingType} onChange={(e) => setShippingType(e.target.value)} />
          </div>
          <Toggle label={<>Direktverkauf <InfoTip text="Käufer können den Artikel ohne vorherige Nachricht direkt kaufen und bezahlen." /></>} checked={sellDirectly} onChange={setSellDirectly} />
          <Textarea label={<>Beschreibungs-Prefix <InfoTip text="Text, der vor jeder Anzeigenbeschreibung eingefügt wird" /></>} value={descPrefix} onChange={(e) => setDescPrefix(e.target.value)} rows={3} />
          <Textarea label={<>Beschreibungs-Suffix <InfoTip text="Text, der nach jeder Anzeigenbeschreibung eingefügt wird" /></>} value={descSuffix} onChange={(e) => setDescSuffix(e.target.value)} rows={3} />
        </Section>

        <Section icon="refresh" title="Republication & Preisreduktion" desc="Intervall für Neueinstellungen und automatische Preissenkung." meta={aprEnabled ? 'Aktiv' : 'Inaktiv'} open={sections.isOpen('apr')} onToggle={() => sections.toggle('apr')}>
          <Input label={<>Republication-Intervall (Tage) <InfoTip text="Anzeige wird neu eingestellt, wenn mehr als N volle Tage seit dem letzten Publish vergangen sind. Beispiel: Bei 7 wird frühestens nach 8 Kalendertagen repostet, weil der Bot auf ganze Tage abrundet und auf strikt-größer prüft." /></>} type="number" min="1" value={republication} onChange={(e) => setRepublication(e.target.value)} placeholder="z.B. 7" />
          <Toggle label={<>Preisreduktion aktiviert <InfoTip text="Senkt den Preis automatisch bei jedem Repost. Der erste Repost ändert den Preis nie — die Reduktion beginnt erst ab dem zweiten Repost." /></>} checked={aprEnabled} onChange={setAprEnabled} />
          {aprEnabled && (
            <>
              <div className={rows.aprGrid}>
                <div className={rows.aprStrategy}>
                  <Select label={<>Strategie <InfoTip text="Prozentual: Senkt den Preis um X% des aktuellen Preises pro Repost (Zinseszins-Effekt). Fester Betrag: Senkt um einen fixen Euro-Betrag pro Repost (gleichmäßige Schritte). Tipp: Prozentual für teure Artikel, fester Betrag für günstige." /></>} options={STRATEGY_OPTIONS} value={aprStrategy} onChange={(e) => setAprStrategy(e.target.value)} />
                </div>
                <div className={rows.aprAmount}>
                  <Input label={<>Betrag <InfoTip text="Wie viel pro Repost gesenkt wird. Bei Prozentual: z.B. 5 = 5% vom aktuellen Preis. Bei Fester Betrag: z.B. 5 = 5 € weniger pro Repost. Alle Preise werden auf ganze Euro gerundet." /></>} type="number" min="0" step="1" placeholder="z.B. 5" value={aprAmount} onChange={(e) => setAprAmount(e.target.value)} />
                </div>
                <div className={rows.aprMin}>
                  <Input label={<>Mindestpreis (€) <InfoTip text="Untergrenze: Der Preis wird nie unter diesen Wert gesenkt. Pflichtfeld wenn Preisreduktion aktiviert ist." /></>} type="number" min="0" step="1" placeholder="z.B. 10" required value={aprMinPrice} onChange={(e) => setAprMinPrice(e.target.value)} />
                </div>
                <div className={rows.aprReposts}>
                  <Input label={<><span className={rows.labelLong}>Verzögerung (Reposts)</span><span className={rows.labelShort}>Reposts warten</span> <InfoTip text="Wartet N zusätzliche Reposts bevor die erste Preissenkung greift. Beispiel: Bei 2 bleiben die ersten 3 Reposts zum vollen Preis (1 implizit + 2 Verzögerung), ab Repost 4 wird gesenkt. Empfohlen wenn der Artikel zuerst zum Vollpreis Chancen haben soll." /></>} type="number" min="0" step="1" placeholder="0" value={aprDelayReposts} onChange={(e) => setAprDelayReposts(e.target.value)} />
                </div>
                <div className={rows.aprDays}>
                  <Input label={<><span className={rows.labelLong}>Verzögerung (Tage)</span><span className={rows.labelShort}>Tage warten</span> <InfoTip text="Senkt den Preis erst, wenn seit dem letzten Publish mindestens N Tage vergangen sind. Achtung: Der Zähler startet bei jedem Repost neu! Wenn delay_days größer als das Republication-Intervall ist, greift die Reduktion nie. Tipp: Nutze stattdessen Verzögerung (Reposts) — das ist zuverlässiger." /></>} type="number" min="0" step="1" placeholder="0" value={aprDelayDays} onChange={(e) => setAprDelayDays(e.target.value)} />
                </div>
              </div>
              {(parseInt(aprDelayDays) || 0) > (parseInt(republication) || 7) && (
                <Notice tone="warning" title="Verzögerung (Tage) wirkungslos">
                  Der Bot setzt updated_on nach jedem Repost neu. Zwischen zwei Reposts vergehen nur ~{parseInt(republication) || 7} Tage,
                  aber die Verzögerung erfordert {parseInt(aprDelayDays)} Tage — die Bedingung wird nie erfüllt.
                  Nutze stattdessen Verzögerung (Reposts).
                </Notice>
              )}
              <Toggle label={<>Auch bei Update anwenden <InfoTip text="Senkt den Preis auch beim update-Befehl (Text-/Bildänderungen), nicht nur beim publish (Neu-Einstellen). Nur die Tage-Verzögerung wird dabei berücksichtigt, die Repost-Verzögerung nicht." /></>} checked={aprOnUpdate} onChange={setAprOnUpdate} />
            </>
          )}
        </Section>

        <Section icon="chat" title="KI-Nachrichten" desc="Automatische Antworten auf Kleinanzeigen-Nachrichten — per LLM oder als feste Abwesenheitsnotiz." meta={AI_MSG_MODE_LABELS[aiMsgMode]} open={sections.isOpen('ai-msg')} onToggle={() => sections.toggle('ai-msg')}>
          {!isAiAvailable && (
            <Notice silent bordered compact tone="info" className={styles.noticeGap}>
              KI-Antworten (Review/Auto) benötigen einen OpenRouter API-Key. {aiKeyHint(user?.role === 'admin')} Die Abwesenheitsnotiz funktioniert auch ohne Key.
            </Notice>
          )}
          <Select
            label={<>Modus <InfoTip text={"Aus — Keine automatischen Antworten.\n\nAbwesenheit — Feste Notiz an jeden Käufer, ganz ohne KI.\n\nReview — Die KI schlägt Antworten vor, du bestätigst jede.\n\nAuto — Die KI antwortet sofort und automatisch."} /></>}
            labelAside={aiMsgMode !== 'off' ? <ResponderActiveBadge /> : undefined}
            options={responderModeOptions(isAiAvailable)}
            value={aiMsgMode}
            onChange={(e) => setAiMsgMode(e.target.value)}
          />
          {aiMsgMode !== 'off' && <ResponderStatusLine />}
          {aiMsgMode === 'out_of_office' && (
            <Textarea
              label={<>Abwesenheits-Nachricht <InfoTip text="Diese feste Nachricht wird einmal pro Konversation an jeden Käufer gesendet, der dir schreibt. Ideal für Urlaub: nenne z.B. den frühesten Versandtermin." /></>}
              value={aiMsgOooMessage}
              onChange={(e) => setAiMsgOooMessage(e.target.value)}
              rows={4}
              placeholder={"Hallo! Ich bin aktuell im Urlaub und kann frühestens ab dem 15.07. verschicken. Deine Nachricht ist angekommen — ich melde mich, sobald ich zurück bin. Beste Grüße"}
            />
          )}
          {aiMsgMode !== 'off' && aiMsgMode !== 'out_of_office' && isAiAvailable && (
            <>
              {/* Availability schedule builder */}
              <div>
                <FieldLabel>Verfügbarkeitszeiten <InfoTip text="Wann bist du für Abholung erreichbar? Die KI nennt diese Zeiten bei Terminanfragen." /></FieldLabel>
                {aiMsgAvailability.length > 0 && (
                  <div className={styles.availabilityHeader}>
                    <FieldLabel as="span">Tage</FieldLabel>
                    <FieldLabel as="span">Von</FieldLabel>
                    <FieldLabel as="span">Bis</FieldLabel>
                    <span />
                  </div>
                )}
                {aiMsgAvailability.map((slot, i) => (
                  <div key={i} className={styles.availabilityRow}>
                    <div className={styles.availabilityField}>
                      <div className={styles.availabilityFieldLabel}><FieldLabel as="span">Tage</FieldLabel></div>
                      <Select
                        aria-label="Tage"
                        flush
                        options={[
                          { value: 'Werktags', label: 'Werktags (Mo–Fr)' },
                          { value: 'Wochenende', label: 'Wochenende (Sa–So)' },
                          { value: 'Montag', label: 'Montag' },
                          { value: 'Dienstag', label: 'Dienstag' },
                          { value: 'Mittwoch', label: 'Mittwoch' },
                          { value: 'Donnerstag', label: 'Donnerstag' },
                          { value: 'Freitag', label: 'Freitag' },
                          { value: 'Samstag', label: 'Samstag' },
                          { value: 'Sonntag', label: 'Sonntag' },
                          { value: 'Täglich', label: 'Täglich' },
                        ]}
                        value={slot.days}
                        onChange={(e) => updateAvailability(i, 'days', e.target.value)}
                      />
                    </div>
                    <div className={styles.availabilityField}>
                      <div className={styles.availabilityFieldLabel}><FieldLabel as="span">Von</FieldLabel></div>
                      <Input aria-label="Von" type="time" flush value={slot.from} onChange={(e) => updateAvailability(i, 'from', e.target.value)} />
                    </div>
                    <div className={styles.availabilityField}>
                      <div className={styles.availabilityFieldLabel}><FieldLabel as="span">Bis</FieldLabel></div>
                      <Input aria-label="Bis" type="time" flush value={slot.to} min={slot.from} onChange={(e) => updateAvailability(i, 'to', e.target.value)} />
                    </div>
                    <Button variant="danger" size="icon" onClick={() => removeAvailability(i)} title="Entfernen" aria-label="Entfernen" className={styles.availabilityRemove}><UiIcon name="close" size="sm" /></Button>
                  </div>
                ))}
                <Button variant="outline" size="sm" onClick={addAvailability}>+ Zeitfenster hinzufügen</Button>
              </div>

              <Textarea
                label={<>Persönlichkeit <InfoTip text="Beschreibe wie die KI schreiben soll: Charakter, Tonalität, Begrüßung, Verabschiedung — alles in einem Prompt. Preisregeln, Sicherheit und Termin-Schutz sind fest eingebaut und können hier nicht überschrieben werden." /></>}
                value={aiMsgPersonality}
                onChange={(e) => setAiMsgPersonality(e.target.value)}
                rows={5}
                placeholder={"Du bist freundlich und locker. Duze den Käufer. Schreibe kurz in 2-3 Sätzen, maximal 4. Benutze gelegentlich Emojis aber übertreibe nicht. Klinge wie ein netter Nachbar, nicht wie ein Geschäft.\n\nStarte Nachrichten mit \"Hey\" oder \"Moin\".\nVerabschiede dich mit \"VG\" oder \"Beste Grüße\"."}
              />
              <Textarea
                label={<>Eigene Regeln <InfoTip text="Eine Regel pro Zeile. Ergänzt die eingebauten Sicherheits- und Preisregeln (die nicht überschrieben werden können)." /></>}
                value={aiMsgRules}
                onChange={(e) => setAiMsgRules(e.target.value)}
                rows={5}
                placeholder={"Bei 'Ist noch da?' → Ja + Versand anbieten\nBei Fragen zum Zustand → auf Beschreibung verweisen\nBei PayPal-Anfrage → nur Friends & Family"}
              />
              <Textarea
                label={<>Eskalations-Keywords <InfoTip text="Ein Wort pro Zeile. Bei diesen Wörtern wird die Nachricht zur manuellen Prüfung weitergeleitet statt automatisch beantwortet." /></>}
                value={aiMsgEscalate}
                onChange={(e) => setAiMsgEscalate(e.target.value)}
                rows={3}
                placeholder={"Tausch\nPaySafe\nRatenzahlung\nWestern Union\nGeschenkkarte\nKäuferschutz-Link"}
              />
            </>
          )}
          {aiMsgMode !== 'off' && (
            <Section
              nested
              title="Nachrichten-Schutz"
              desc="Schutz vor Sperren — automatische Anmeldung und Limits für Auto-Antworten."
              open={sections.isOpen('ai-protection')}
              onToggle={() => sections.toggle('ai-protection')}
            >
              <ResponderProtectionSettings value={aiMsgProtection} onChange={setAiMsgProtection} />
            </Section>
          )}
        </Section>

        {/* Saved at once per device; not part of „Profil speichern“. */}
        <NotificationsSection open={sections.isOpen('notifications')} onToggle={() => sections.toggle('notifications')} />
        <DeviceAppSection open={sections.isOpen('device')} onToggle={() => sections.toggle('device')} />
        <StorageSection open={sections.isOpen('storage')} onToggle={() => sections.toggle('storage')} />
        <DangerZoneSection open={sections.isOpen('danger')} onToggle={() => sections.toggle('danger')} />
      </div>

      <ActionDock status="Hinweise & App sofort gesichert">
        <Button variant="darkPrimary" size="sm" onClick={handleSave} loading={saving} aria-label="Profil speichern" title="Profil speichern">
          {!saving && <AdMenuIcon paths={AD_MENU_ICONS.Vorlage} />}
          <DockLabel>Profil speichern</DockLabel>
        </Button>
      </ActionDock>
    </PageContainer>
  );
}
