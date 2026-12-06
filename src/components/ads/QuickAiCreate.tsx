'use client';

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useGenerateAd, useCreateAd, type GenerateAdResponse } from '@/hooks/useAds';
import { useAiAvailable } from '@/hooks/useAiAvailable';
import { useAuth } from '@/hooks/useAuth';
import { aiKeyHint } from '@/lib/ai/key-hint';
import { useIsPhone } from '@/hooks/useIsPhone';
import { useStagedImages } from '@/hooks/useStagedImages';
import { preparingLabel } from '@/lib/images/prepare';
import { Button, LinkButton, TileRemoveButton, ImagePreview, Spinner, UiIcon, useToast } from '@/components/ui';
import { api } from '@/lib/api/client';
import { AttributeChips } from '@/components/ads/AttributeChips';
import { buildEnumChipLabels } from '@/lib/ads/chip-attrs';
import { dropGoneAttributes, droppedAttributesNote } from '@/lib/ads/attribute-checks';
import { loadCatalog } from '@/lib/ads/category-attributes-client';
import { priceHintLine } from '@/lib/ads/price-hint-line';
import { useAiAdHandOff } from '@/hooks/useAiAdHandOff';
import { showGenerationNotices } from '@/lib/ads/generation-notices';
import { QuickAiResultModal } from './QuickAiResultModal';
import styles from './QuickAiCreate.module.scss';

export interface QuickAiCreateHandle {
  addFiles: (files: File[]) => void;
}

interface AiPriceHint {
  uvp?: number | null;
  market_low?: number | null;
  market_high?: number | null;
  suggestion?: number | null;
  condition_note?: string;
}

interface GeneratedAd {
  title?: string;
  description?: string;
  price?: number | null;
  price_type?: string;
  category?: string;
  type?: string;
  shipping_type?: string;
  price_hint?: AiPriceHint;
  [key: string]: unknown;
}

export const QuickAiCreate = forwardRef<QuickAiCreateHandle>(function QuickAiCreate(_, ref) {
  const { isAiAvailable } = useAiAvailable();
  const { user } = useAuth();
  // Phones: the generate button at the `sm` size, the input keeps the room
  const buttonSize = useIsPhone() ? 'sm' : undefined;
  const generateAd = useGenerateAd();
  const createAd = useCreateAd();
  const { toast } = useToast();
  const { staged, stagedFiles, sentFiles, fileInputKey, preparing, addFiles, removeAt, markSent, reset, resizeForAi } = useStagedImages();
  const [prompt, setPrompt] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generatedAd, setGeneratedAd] = useState<GeneratedAd | null>(null);
  // Attributes a category change removed from the current ad (shown as a hint under the category)
  const [droppedCount, setDroppedCount] = useState(0);
  const generatedRef = useRef<GeneratedAd | null>(null);
  useEffect(() => { generatedRef.current = generatedAd; }, [generatedAd]);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLInputElement>(null);
  // Latest generator answer: its category hints go to the editor with the ad.
  const lastResult = useRef<GenerateAdResponse | null>(null);
  const { openInForm, handOffIfIncomplete } = useAiAdHandOff(lastResult, sentFiles);

  useImperativeHandle(ref, () => ({
    addFiles: (files: File[]) => {
      addFiles(files);
      promptRef.current?.focus();
    },
  }));

  // One generator call for the bar (new ad) and the result dialog's „Verbessern“ (refines the current ad)
  const runGenerate = useCallback(async (text: string): Promise<boolean> => {
    if (preparing || (!text.trim() && stagedFiles.length === 0)) return false;
    setError(null);
    setIsGenerating(true);

    // Only send files that haven't been sent before
    const toSend = stagedFiles.filter((f) => !sentFiles.includes(f));

    try {
      let images: string[] = [];
      if (toSend.length > 0) {
        images = await resizeForAi(toSend);
        // Abort only if nothing usable remains (no readable image and no text)
        if (images.length === 0 && !text.trim()) {
          setError('Keine der ausgewählten Bilder konnte verarbeitet werden.');
          return false;
        }
      }

      // For refinement: pass current ad as JSON + change request.
      // Image-only refinement (no text) keeps the current ad as context — identical to the KI-Chat.
      let finalPrompt = text.trim();
      if (generatedAd) {
        const change = finalPrompt || (toSend.length > 0 ? 'Analysiere die neuen Bilder und verbessere die Anzeige.' : '');
        if (change) {
          finalPrompt = `${JSON.stringify(generatedAd)}\n\nÄnderungswunsch: ${change}`;
        }
      }

      const result = await generateAd.mutateAsync({ prompt: finalPrompt, images });
      showGenerationNotices(result, toast);
      lastResult.current = result;
      const ad = result.ad as GeneratedAd;
      setGeneratedAd(ad);
      setDroppedCount(0);
      if (toSend.length > 0) markSent(toSend);
      return true;
    } catch (err) {
      setError((err as Error).message);
      toast('error', (err as Error).message);
      return false;
    } finally {
      setIsGenerating(false);
    }
  }, [preparing, stagedFiles, sentFiles, generatedAd, generateAd, markSent, resizeForAi, toast]);

  // A category change drops the attribute chips the new category lacks; matching ones stay.
  const handleAdChange = useCallback((patch: Partial<GeneratedAd>) => {
    setGeneratedAd((prev) => (prev ? { ...prev, ...patch } : prev));
    const category = patch.category;
    if (category === undefined) return;
    setDroppedCount(0);
    void loadCatalog().then((catalog) => {
      const current = generatedRef.current;
      if (!current || current.category !== category) return;
      const { attributes, dropped } = dropGoneAttributes(current, catalog);
      if (dropped <= 0) return;
      setGeneratedAd((prev) => (prev && prev.category === category ? { ...prev, special_attributes: attributes } : prev));
      setDroppedCount(dropped);
    }).catch(() => {});
  }, []);

  const handleSubmit = useCallback(async () => {
    if (await runGenerate(prompt)) setPrompt('');
  }, [runGenerate, prompt]);

  const handleQuickSave = useCallback(async () => {
    if (!generatedAd) return;
    if (await handOffIfIncomplete(generatedAd)) return;
    setIsSaving(true);
    try {
      const { price_hint: _, ...adFields } = generatedAd;
      const result = await createAd.mutateAsync(adFields as Parameters<typeof createAd.mutateAsync>[0]) as { file: string };

      // Upload images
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
      toast('success', `„${generatedAd.title ?? ''}" gespeichert`);
      setGeneratedAd(null);
      setError(null);
      reset();
      promptRef.current?.focus();
    } catch (err) {
      toast('error', (err as Error).message);
    } finally {
      setIsSaving(false);
    }
  }, [generatedAd, createAd, toast, sentFiles, reset, handOffIfIncomplete]);

  const handleReset = useCallback(() => {
    setGeneratedAd(null);
    setError(null);
    reset();
  }, [reset]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleSubmit();
      }
    },
    [handleSubmit],
  );

  const handleFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.length) addFiles(Array.from(e.target.files));
  }, [addFiles]);

  const handlePaste = useCallback((e: React.ClipboardEvent<HTMLInputElement>) => {
    const all = Array.from(e.clipboardData?.files || []);
    if (!all.length) return;
    e.preventDefault();
    addFiles(all);
  }, [addFiles]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setIsDragOver(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) {
      setIsDragOver(false);
    }
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    addFiles(Array.from(e.dataTransfer.files));
  }, [addFiles]);

  if (!isAiAvailable) {
    return (
      <div className={`${styles.box} ${styles.boxDisabled}`}>
        <div className={styles.inputRow}>
          <Button variant="outline" size="icon" aria-label="Bilder hinzufügen" disabled>
            <UiIcon name="image" size={20} />
          </Button>
          <div className={`${styles.input} ${styles.inputHint}`} title={aiKeyHint(user?.role === 'admin')}>
            <span className={styles.inputHintText}>KI nicht aktiv – API-Key fehlt</span>
          </div>
          <Button variant="primary" size={buttonSize} disabled>
            Anzeige generieren
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      data-quickai
      className={`${styles.box} ${isDragOver ? styles.boxDragOver : ''}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Image strip */}
      {preparing && (
        <div className="imagesPreparing" role="status">
          <Spinner size="sm" />
          {preparingLabel(preparing)}
        </div>
      )}
      {staged.length > 0 && (
        <div className={styles.imageStrip}>
          {staged.map(({ file, url }, i) => (
            <div key={`${file.name}-${i}`} className={styles.thumb}>
              <img
                src={url}
                alt={file.name}
                className={styles.thumbImg}
                draggable={false}
                onClick={() => setPreviewSrc(url)}
              />
              <TileRemoveButton size="sm" onClick={() => removeAt(i)} aria-label={`${file.name} entfernen`} />
            </div>
          ))}
        </div>
      )}

      {/* Hidden file input — key forces fresh DOM element */}
      <input
        key={fileInputKey}
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className={styles.hiddenInput}
        onChange={handleFileChange}
        tabIndex={-1}
      />

      {/* Input row */}
      <div className={styles.inputRow}>
          <Button
            variant="outline"
            size="icon"
            title="Bilder hinzufügen"
            aria-label="Bilder hinzufügen"
            onClick={() => fileInputRef.current?.click()}
          >
            <UiIcon name="image" size={20} />
          </Button>
          <input
            ref={promptRef}
            type="text"
            className={styles.input}
            placeholder="Mit KI erstellen, z. B. „iPhone 14, 128 GB, 400 €“"
            value={prompt}
            maxLength={500}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            disabled={isGenerating && !generatedAd}
          />
          <Button
            variant="primary"
            size={buttonSize}
            onClick={handleSubmit}
            loading={isGenerating && !generatedAd}
            disabled={isGenerating || !!preparing || (!prompt.trim() && stagedFiles.length === 0)}
          >
            {isGenerating && !generatedAd
              ? (stagedFiles.length > 0 ? 'Bilder werden analysiert…' : 'Wird generiert…')
              : 'Anzeige generieren'}
          </Button>
        </div>

      {/* Error */}
      {error && (
        <div className={styles.error}>
          {error}
          <LinkButton tone="muted" className={styles.retryLink} onClick={handleReset}>
            Nochmal versuchen
          </LinkButton>
        </div>
      )}

      {/* Generated ad: edited, refined and saved in the dialog */}
      {generatedAd && (
        <QuickAiResultModal
          ad={generatedAd}
          onChange={handleAdChange}
          priceNote={priceHintLine(generatedAd.price_hint)}
          droppedNote={droppedAttributesNote(droppedCount)}
          chips={(
            <AttributeChips
              attrs={(generatedAd.special_attributes as Record<string, unknown>) ?? {}}
              categoryId={generatedAd.category as string | undefined}
              plainAttrs={buildEnumChipLabels(generatedAd)}
            />
          )}
          onRefine={runGenerate}
          refining={isGenerating}
          onSave={handleQuickSave}
          saving={isSaving}
          onOpenInForm={() => openInForm(generatedAd)}
          onDiscard={handleReset}
        />
      )}

      {previewSrc && <ImagePreview src={previewSrc} onClose={() => setPreviewSrc(null)} />}
    </div>
  );
});
