'use client';

import { useEffect } from 'react';
import { AiGenerator } from '@/components/ads/AiGenerator/AiGenerator';
import { useAiAvailable } from '@/hooks/useAiAvailable';
import { useAuth } from '@/hooks/useAuth';
import { aiKeyHint } from '@/lib/ai/key-hint';
import { EmptyState, PageLoader, UiIcon } from '@/components/ui';

export default function AiGeneratorPage() {
  const { isAiAvailable, isLoading } = useAiAvailable();
  const { user } = useAuth();

  // Set data attribute on mainWrapper to enable full-height layout (only when AI is available)
  useEffect(() => {
    if (!isAiAvailable) return;
    const wrapper = document.querySelector('[class*="mainWrapper"]');
    if (wrapper) {
      wrapper.setAttribute('data-ai-page', 'true');
      return () => wrapper.removeAttribute('data-ai-page');
    }
  }, [isAiAvailable]);

  if (isLoading) {
    return <PageLoader />;
  }

  if (!isAiAvailable) {
    return (
      <EmptyState
        icon={<UiIcon name="bolt" size="4xl" strokeWidth={1.5} />}
        title="KI-Funktion nicht verfügbar"
        message={`Für die KI-Anzeigenerstellung fehlt ein OpenRouter API-Key. ${aiKeyHint(user?.role === 'admin')} Kostenlose Modelle gibt es auf openrouter.ai.`}
      />
    );
  }

  return <AiGenerator />;
}
