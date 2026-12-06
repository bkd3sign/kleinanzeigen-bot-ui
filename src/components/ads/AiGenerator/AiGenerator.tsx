'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { useGenerateAd, useCreateAd, type GenerateAdResponse } from '@/hooks/useAds';
import { useAiAdHandOff } from '@/hooks/useAiAdHandOff';
import { useAuth } from '@/hooks/useAuth';
import { useLeaveGuard } from '@/hooks/useLeaveGuard';
import { Button } from '@/components/ui/Button/Button';
import { useToast } from '@/components/ui/Toast/ToastProvider';
import { Spinner } from '@/components/ui/Spinner/Spinner';
import { DropOverlay, IconTile, ImagePreview, Chip, ChipRow, TileRemoveButton, UiIcon } from '@/components/ui';
import { api } from '@/lib/api/client';
import { useStagedImages, type StagedImage } from '@/hooks/useStagedImages';
import { useSharedContent } from '@/hooks/useSharedContent';
import { preparingLabel, SHARED_PREPARING_LABEL } from '@/lib/images/prepare';
import { CATEGORY_SPINNER_TEXT } from '@/lib/ads/category-source';
import { showGenerationNotices } from '@/lib/ads/generation-notices';
import { AiDraftCard, AiDraftVersionLine } from './AiDraftCard';
import styles from './AiGenerator.module.scss';

const AI_PROMPT_MAX = 500;

/** Example prompts: a short chip label, the full description goes into the input field. */
const EXAMPLE_PROMPTS = [
  { label: 'iPhone 14 Pro 128 GB', prompt: 'iPhone 14 Pro, 128GB, Space Black, sehr guter Zustand, 650€' },
  { label: 'IKEA KALLAX Regal 4×4', prompt: 'IKEA KALLAX Regal 4x4, weiß, leichte Gebrauchsspuren' },
  { label: 'Nintendo Switch OLED', prompt: 'Nintendo Switch OLED mit 3 Spielen und Hülle, kaum benutzt' },
  { label: 'Sony WH-1000XM5', prompt: 'Sony WH-1000XM5 Kopfhörer, ANC, schwarz, OVP' },
  { label: 'Dyson V15 Detect', prompt: 'Dyson V15 Detect Akkusauger, neuwertig, alle Aufsätze dabei' },
];

interface GeneratedAd {
  title?: string;
  description?: string;
  price?: number;
  price_type?: string;
  category?: string;
  type?: string;
  shipping_type?: string;
  [key: string]: unknown;
}

interface ChatMessage {
  type: 'user' | 'bot' | 'loading' | 'error' | 'preview';
  content: string;
  images?: string[];
  ad?: GeneratedAd;
}

export function AiGenerator() {
  const generateAd = useGenerateAd();
  const { user } = useAuth();
  const createAd = useCreateAd();
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const chatRef = useRef<HTMLDivElement>(null);
  // Latest generator answer: its category hints go to the editor with the ad.
  const lastResult = useRef<GenerateAdResponse | null>(null);

  const { staged, stagedFiles, sentFiles, fileInputKey, preparing, addFiles, removeAt, clearStaged, markSent, reset, resizeForAi } = useStagedImages();
  const { openInForm, handOffIfIncomplete } = useAiAdHandOff(lastResult, sentFiles);
  const [prompt, setPrompt] = useState('');
  const [currentAd, setCurrentAd] = useState<GeneratedAd | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [showExamples, setShowExamples] = useState(true);
  const [isDragOver, setIsDragOver] = useState(false);
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Photos shared to the app (?shared=<id>) are read and converted before they reach the staging strip: that counts as
  // „photos being prepared“ too, or a paid generation could start without them.
  const sharedId = useSearchParams().get('shared');
  const shared = useSharedContent(sharedId);
  const busyPreparing = !!preparing || (!!sharedId && shared.loading);

  // A typed prompt, staged photos, the conversation and the generated ad exist only on this page.
  useLeaveGuard(prompt.trim() !== '' || stagedFiles.length > 0 || messages.length > 0 || currentAd !== null || busyPreparing);

  // Object URLs for images shown in the chat history — revoked on reset/unmount.
  const chatImageUrls = useRef<string[]>([]);
  const revokeChatImageUrls = useCallback(() => {
    for (const url of chatImageUrls.current) URL.revokeObjectURL(url);
    chatImageUrls.current = [];
  }, []);
  useEffect(() => revokeChatImageUrls, [revokeChatImageUrls]);

  // Pick up staged files from ads page drop
  useEffect(() => {
    const win = window as unknown as Record<string, unknown>;
    const raw = win.__aiStagedFiles as File[] | undefined;
    if (raw?.length) {
      addFiles(raw);
      delete win.__aiStagedFiles;
    }
  }, [addFiles]);

  // Photos and text shared to the app (?shared=<id>, chosen „Mit KI erstellen“ on /ads/new): staged and put into the
  // prompt field only. Nothing is sent: the user starts the generation (it costs OpenRouter credit).
  const appliedShare = useRef<string | null>(null);
  useEffect(() => {
    if (!sharedId || shared.loading || appliedShare.current === sharedId) return;
    appliedShare.current = sharedId;
    if (shared.files.length > 0) void addFiles(shared.files);
    const sharedPrompt = [shared.title, shared.text].filter(Boolean).join('\n');
    // The field's own limit: programmatic values bypass `maxLength`, and a longer prompt would end in a 400 on „Generieren“.
    if (sharedPrompt.length > AI_PROMPT_MAX) toast('info', `Der geteilte Text war länger als ${AI_PROMPT_MAX} Zeichen und wurde gekürzt.`);
    if (sharedPrompt) setPrompt((prev) => prev || sharedPrompt.slice(0, AI_PROMPT_MAX));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedId, shared, addFiles]);

  // Auto-scroll chat to bottom on new messages
  useEffect(() => {
    if (chatRef.current) {
      chatRef.current.scrollTop = chatRef.current.scrollHeight;
    }
  }, [messages, isGenerating]);

  // Auto-resize textarea
  const handleInput = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 150) + 'px';
  }, []);

  const handleGenerate = useCallback(async () => {
    const text = prompt.trim();
    const isRefining = !!currentAd;
    // Only send files that haven't been sent before
    const toSend = stagedFiles.filter((f) => !sentFiles.includes(f));
    if (busyPreparing || (!text && toSend.length === 0)) return;

    // Create persistent preview URLs for the chat history, then clear the staging strip
    const previewUrls = toSend.map((f) => URL.createObjectURL(f));
    chatImageUrls.current.push(...previewUrls);
    if (toSend.length > 0) clearStaged();

    // Add user message with text and/or image previews
    setMessages((prev) => [...prev, { type: 'user', content: text, images: previewUrls }]);
    setPrompt('');
    setShowExamples(false);
    if (textareaRef.current) {
      textareaRef.current.style.height = '';
    }
    setIsGenerating(true);

    try {
      let images: string[] = [];
      if (toSend.length > 0) {
        images = await resizeForAi(toSend);
        // Abort only if nothing usable remains (no readable image and no text)
        if (images.length === 0 && !text) {
          setMessages((prev) => [...prev, { type: 'error', content: 'Keine der ausgewählten Bilder konnte verarbeitet werden.' }]);
          return;
        }
      }

      // For refinement: pass current ad as JSON + change request.
      // Image-only refinement (no text) keeps the current ad as context.
      let finalPrompt = text;
      if (isRefining) {
        const change = text || (toSend.length > 0 ? 'Analysiere die neuen Bilder und verbessere die Anzeige.' : '');
        finalPrompt = `${JSON.stringify(currentAd)}\n\nÄnderungswunsch: ${change}`;
      }

      const result = await generateAd.mutateAsync({
        prompt: finalPrompt || '',
        images,
      });

      showGenerationNotices(result, toast);
      lastResult.current = result;
      const ad = result.ad as GeneratedAd;
      if (toSend.length > 0) markSent(toSend);
      setCurrentAd(ad);

      // Add preview message
      setMessages((prev) => [
        ...prev,
        {
          type: 'preview',
          content: isRefining ? 'Anzeige aktualisiert:' : 'Anzeige generiert:',
          ad,
        },
      ]);
    } catch (err) {
      toast('error', (err as Error).message);
      setMessages((prev) => [
        ...prev,
        { type: 'error', content: (err as Error).message },
      ]);
    } finally {
      setIsGenerating(false);
    }
  }, [prompt, busyPreparing, stagedFiles, sentFiles, currentAd, generateAd, toast, clearStaged, markSent, resizeForAi]);

  const handleQuickSave = useCallback(async () => {
    if (!currentAd) return;
    if (await handOffIfIncomplete(currentAd)) return;
    setIsSaving(true);
    try {
      const { price_hint: _, ...adFields } = currentAd;
      const result = await createAd.mutateAsync({
        ...adFields,
        title: String(currentAd.title ?? ''),
        description: String(currentAd.description ?? ''),
      } as Parameters<typeof createAd.mutateAsync>[0]) as { file: string };

      // Upload collected images
      if (sentFiles.length > 0) {
        const url = '/api/images/upload?file=' + encodeURIComponent(result.file);
        for (const file of sentFiles) {
          const formData = new FormData();
          formData.append('files', file);
          const res = await api.upload<{ rejected?: { name: string; reason: string }[] }>(url, formData).catch(() => null);
          for (const r of res?.rejected ?? []) {
            toast('error', `${r.name}: ${r.reason}`);
          }
        }
      }
      toast('success', `„${currentAd.title}" gespeichert`);
      setCurrentAd(null);
      setMessages([]);
      setShowExamples(true);
      reset();
      revokeChatImageUrls();
      textareaRef.current?.focus();
    } catch (err) {
      toast('error', (err as Error).message);
    } finally {
      setIsSaving(false);
    }
  }, [currentAd, createAd, toast, sentFiles, reset, revokeChatImageUrls, handOffIfIncomplete]);

  const handleReset = useCallback(() => {
    setCurrentAd(null);
    setMessages([]);
    setShowExamples(true);
    reset();
    revokeChatImageUrls();
  }, [reset, revokeChatImageUrls]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleGenerate();
      }
    },
    [handleGenerate],
  );

  const handleFileSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.length) addFiles(Array.from(e.target.files));
  }, [addFiles]);

  // Paste images from clipboard
  const handlePaste = useCallback((e: React.ClipboardEvent) => {
    const all = Array.from(e.clipboardData?.files || []);
    if (!all.length) return;
    e.preventDefault();
    addFiles(all);
  }, [addFiles]);

  // Drag & drop with fullscreen overlay
  const dragCounter = useRef(0);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    dragCounter.current = 0;
    setIsDragOver(false);
    addFiles(Array.from(e.dataTransfer.files));
  }, [addFiles]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }, []);

  const handleDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    dragCounter.current++;
    if (e.dataTransfer.types.includes('Files')) {
      setIsDragOver(true);
    }
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    dragCounter.current--;
    if (dragCounter.current === 0) {
      setIsDragOver(false);
    }
  }, []);

  // Own avatar: initials of the signed-in user (same rule as the profile menu)
  const initials = (user?.display_name || user?.email || '')
    .split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || '?';

  // The newest draft (the editable card) and every photo sent so far (its gallery, cover first)
  const lastPreviewIndex = messages.map((m) => m.type).lastIndexOf('preview');
  const sentImages = messages.flatMap((m) => (m.type === 'user' ? m.images ?? [] : []));

  return (
    <div
      className={styles.wrapper}
      onDrop={handleDrop}
      onDragOver={handleDragOver}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
    >
      {isDragOver && <DropOverlay />}

      {/* Scrollable chat area */}
      <div className={styles.chatArea} ref={chatRef}>
        {/* Welcome card with example prompts */}
        {messages.length === 0 && !currentAd && (
          <div className={styles.welcome}>
            <IconTile size="sm"><UiIcon name="sparkle" size={16} /></IconTile>
            <div className={styles.welcomeText}>
              <strong className={styles.welcomeTitle}>Beschreibe oder fotografiere, was du verkaufen möchtest.</strong>
              <span className={styles.welcomeDesc}>
                Lade Fotos hoch oder beschreibe deinen Artikel – die KI erkennt Zustand, Marke und Details und erstellt
                daraus einen Inserat-Entwurf. Jede Änderung kannst du danach im Chat nachjustieren.
              </span>
              {showExamples && (
                <div className={styles.examples}>
                  <span className={styles.examplesLabel}>Beispiele:</span>
                  <ChipRow>
                    {EXAMPLE_PROMPTS.map(({ label, prompt: example }) => (
                      <Chip
                        key={label}
                        title={example}
                        onClick={() => {
                          setPrompt(example);
                          textareaRef.current?.focus();
                        }}
                      >
                        {label}
                      </Chip>
                    ))}
                  </ChipRow>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Messages */}
        {messages.map((msg, i) => {
          if (msg.type === 'user') {
            const photos = msg.images?.length ?? 0;
            return (
              <div key={i} className={styles.rowUser}>
                <div className={styles.messageUser}>
                  {photos > 0 && (
                    <>
                      <span className={styles.bubbleHead}>{photos === 1 ? '1 Foto angehängt' : `${photos} Fotos angehängt`}</span>
                      <div className={styles.messageImages}>
                        {msg.images!.map((src, j) => (
                          <img key={j} src={src} alt="" className={styles.messageImage} draggable={false} onClick={() => setPreviewSrc(src)} />
                        ))}
                      </div>
                    </>
                  )}
                  {msg.content && <span>{msg.content}</span>}
                </div>
                <span className={styles.avatarUser} aria-hidden="true">{initials}</span>
              </div>
            );
          }
          if (msg.type === 'error') {
            return (
              <div key={i} className={styles.rowBot}>
                <BotAvatar />
                <div className={`${styles.messageBot} ${styles.messageError}`}>Fehler: {msg.content}</div>
              </div>
            );
          }
          if (msg.type === 'preview' && msg.ad) {
            const version = messages.slice(0, i + 1).filter((m) => m.type === 'preview').length;
            // Only the newest draft is editable; earlier ones fold to one line
            if (i !== lastPreviewIndex || !currentAd) {
              return (
                <div key={i} className={styles.rowBot}>
                  <BotAvatar />
                  <AiDraftVersionLine ad={msg.ad} version={version} />
                </div>
              );
            }
            return (
              <div key={i} className={styles.rowBot}>
                <BotAvatar />
                <div className={styles.messageDraft}>
                  <span className={styles.draftLead}>
                    {version === 1
                      ? 'Ich habe dein Inserat zusammengestellt – mit denselben Feldern wie im Formular. Du kannst alles direkt hier anpassen:'
                      : 'Ich habe den Entwurf angepasst:'}
                  </span>
                  <AiDraftCard
                    ad={currentAd}
                    version={version}
                    images={sentImages}
                    onChange={(patch) => setCurrentAd((prev) => (prev ? { ...prev, ...patch } : prev))}
                    onPreview={setPreviewSrc}
                    onAddPhotos={() => fileInputRef.current?.click()}
                    onSuggestion={(text) => { setPrompt(text); textareaRef.current?.focus(); }}
                    onSave={handleQuickSave}
                    saving={isSaving}
                    onOpenInForm={() => currentAd && openInForm(currentAd)}
                    onDiscard={handleReset}
                  />
                </div>
              </div>
            );
          }
          return (
            <div key={i} className={styles.rowBot}>
              <BotAvatar />
              <div className={styles.messageBot}>{msg.content}</div>
            </div>
          );
        })}

        {/* Loading indicator */}
        {isGenerating && (
          <div className={styles.rowBot}>
            <BotAvatar />
            <div className={`${styles.messageBot} ${styles.messageLoading}`}>
              <Spinner size="sm" />
              <span className={styles.loadingText}>
                {`${currentAd
                  ? 'Anzeige wird verbessert…'
                  : stagedFiles.length > 0
                    ? 'Bilder werden analysiert und Anzeige generiert…'
                    : 'Anzeige wird generiert…'} ${CATEGORY_SPINNER_TEXT}`}
              </span>
            </div>
          </div>
        )}
      </div>


      {/* Fullscreen image preview */}
      {previewSrc && <ImagePreview src={previewSrc} onClose={() => setPreviewSrc(null)} />}

      {/* Hidden file input — key forces fresh DOM element after each use */}
      <input
        key={fileInputKey}
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className={styles.hiddenInput}
        onChange={handleFileSelect}
        tabIndex={-1}
      />

      {/* Sticky composer: one white box (attached photos on top, then photos button, text, send) and a hint line */}
      <div className={styles.inputArea}>
        <div className={styles.composer}>
          {busyPreparing && (
            <div className={`imagesPreparing ${styles.composerAttachments}`} role="status">
              <Spinner size="sm" />
              {preparing ? preparingLabel(preparing) : SHARED_PREPARING_LABEL}
            </div>
          )}
          {staged.length > 0 && (
            <StagingStrip
              images={staged}
              onRemove={removeAt}
              onPreview={setPreviewSrc}
            />
          )}
          <div className={styles.composerRow}>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => fileInputRef.current?.click()}
            title="Bilder hinzufügen"
            aria-label="Bilder hinzufügen"
          >
            <UiIcon name="image" size={18} />
          </Button>

          <textarea
            ref={textareaRef}
            className={styles.textInput}
            value={prompt}
            maxLength={AI_PROMPT_MAX}
            onChange={(e) => { setPrompt(e.target.value); handleInput(); }}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={
              currentAd
                ? 'Entwurf verbessern, z. B. „Preis auf 500 €“ oder „Beschreibung kürzer“ …'
                : 'Beschreibe deinen Artikel oder lade Fotos hoch …'
            }
            rows={1}
          />

          <Button
            variant="primary"
            size="md"
            onClick={handleGenerate}
            loading={isGenerating}
            disabled={busyPreparing || (!prompt.trim() && stagedFiles.length === 0)}
          >
            {currentAd ? 'Verbessern' : 'Generieren'}
          </Button>
          </div>
        </div>
        <div className={styles.composerHint}>
          <span>Fotos hineinziehen oder Stichworte eingeben</span>
          <span className={styles.composerKeys}>Senden mit <kbd className={styles.kbd}>Enter ↵</kbd></span>
        </div>
      </div>
    </div>
  );
}

/** The KI's avatar beside its messages. */
function BotAvatar() {
  return <span className={styles.avatarBot} aria-hidden="true"><UiIcon name="sparkle" size={14} /></span>;
}

// Photos waiting to be sent, inside the composer: count, then small tiles (tap to preview, × to remove).
// Object-URL lifecycle is owned by useStagedImages.
function StagingStrip({
  images,
  onRemove,
  onPreview,
}: {
  images: StagedImage[];
  onRemove: (index: number) => void;
  onPreview: (src: string) => void;
}) {
  return (
    <div className={styles.composerAttachments}>
      <span className={styles.attachmentsLabel}>{images.length === 1 ? '1 Foto bereit' : `${images.length} Fotos bereit`}</span>
      <div className={styles.stagingStrip}>
        {images.map(({ file, url }, i) => (
          <div key={`${file.name}-${i}`} className={styles.stagedThumb}>
            <img
              src={url}
              alt={file.name}
              draggable={false}
              onClick={() => onPreview(url)}
            />
            <TileRemoveButton size="sm" onClick={() => onRemove(i)} aria-label={`${file.name} entfernen`} />
          </div>
        ))}
      </div>
    </div>
  );
}

