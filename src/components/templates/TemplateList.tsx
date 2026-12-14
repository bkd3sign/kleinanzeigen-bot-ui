'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api/client';
import { AI_AD_HINTS_KEY } from '@/lib/ads/ai-ad-hints';
import { useCategoryName, unknownCategoryTitle } from '@/hooks/useCategories';
import { Button, Badge, DropdownMenu, PageAction, PageContainer, PageLoader, PageSections, EmptyState, PageHeader, ShowMoreList, UiIcon } from '@/components/ui';
import type { DropdownMenuItem } from '@/components/ui';
import { showConfirm } from '@/components/ui/Modal/Modal';
import { getStatusVariant } from '@/lib/ads/status';
import { isOutdated, issueReason } from '@/lib/ads/catalog-check';
import type { CatalogIssue } from '@/types/catalog';
import { useToast } from '@/components/ui/Toast/ToastProvider';
import styles from './TemplateList.module.scss';

interface Template {
  slug: string;
  name: string;
  description?: string;
  category?: string;
  locked_fields?: string[];
  catalog_issues?: CatalogIssue[];
  ad_data?: Record<string, unknown>;
}

export function TemplateList() {
  const router = useRouter();
  const { toast } = useToast();
  const [templates, setTemplates] = useState<Template[]>([]);
  const [loading, setLoading] = useState(true);

  const loadTemplates = useCallback(async () => {
    try {
      const data = await api.get<{ templates: Template[] }>('/api/templates');
      setTemplates(data.templates ?? []);
    } catch {
      // handled
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  const handleDelete = useCallback(
    async (tpl: Template) => {
      const confirmed = await showConfirm(
        'Vorlage löschen',
        `Soll die Vorlage „${tpl.name}“ wirklich gelöscht werden?`,
        'Löschen',
        'Abbrechen',
        undefined,
        'dangerSolid',
      );
      if (confirmed) {
        try {
          await api.delete(`/api/templates/${tpl.slug}`);
          toast('success', 'Vorlage gelöscht');
          loadTemplates();
        } catch {
          // handled
        }
      }
    },
    [loadTemplates, toast],
  );

  const handleUseTemplate = useCallback(
    async (tpl: Template) => {
      try {
        const result = await api.post<{
          ad_data: Record<string, unknown>;
          locked_fields?: string[];
          template_name?: string;
          source_ad_file?: string | null;
          template_slug?: string;
        }>(`/api/ads/from-template/${tpl.slug}`);
        sessionStorage.setItem('ai_ad_data', JSON.stringify(result.ad_data));
        sessionStorage.removeItem(AI_AD_HINTS_KEY); // hints belong to a generator hand-over only
        if (result.locked_fields?.length) {
          sessionStorage.setItem('template_locked_fields', JSON.stringify(result.locked_fields));
        }
        if (result.template_name) {
          sessionStorage.setItem('template_name', result.template_name);
        }
        if (result.source_ad_file) {
          sessionStorage.setItem('template_source_ad_file', result.source_ad_file);
        }
        if (result.template_slug) {
          sessionStorage.setItem('template_slug', result.template_slug);
        }
        router.push('/ads/new');
      } catch (err) {
        toast('error', (err as Error).message);
      }
    },
    [router, toast],
  );

  if (loading) return <PageLoader />;

  return (
    <PageContainer width="subpage" className="animFadeIn">
      <PageHeader
        eyebrow="Wiederverwendbar"
        title="Vorlagen"
        subtitle="Gespeicherte Anzeigen-Grundlagen für schnelleres Erstellen."
        actions={
          <PageAction primary onClick={() => router.push('/templates?new=1')}>
            <UiIcon name="plus" />
            Neue Vorlage
          </PageAction>
        }
      />
      <PageSections>

      {templates.length === 0 ? (
        <EmptyState
          icon={<UiIcon name="fileTextPath" size={48} strokeWidth={1.5} />}
          title="Keine Vorlagen vorhanden"
          message="Erstelle eine Vorlage, um Anzeigen schneller zu erstellen."
          action={
            <Button variant="primary" onClick={() => router.push('/templates?new=1')}>
              Erste Vorlage erstellen
            </Button>
          }
        />
      ) : (
        <ShowMoreList items={templates}>
          {(shown, listId) => (
            <div id={listId} className={styles.grid}>
              {shown.map((tpl, i) => (
                <TemplateCard
                  key={tpl.slug}
                  template={tpl}
                  onUse={handleUseTemplate}
                  onEdit={(t) => router.push(`/templates?slug=${encodeURIComponent(t.slug)}`)}
                  onDelete={handleDelete}
                  style={{ '--anim-delay': `${i * 50}ms` } as React.CSSProperties}
                />
              ))}
            </div>
          )}
        </ShowMoreList>
      )}
      </PageSections>
    </PageContainer>
  );
}

function TemplateCard({
  template: tpl,
  onUse,
  onEdit,
  onDelete,
  style,
}: {
  template: Template;
  onUse: (t: Template) => void;
  onEdit: (t: Template) => void;
  onDelete: (t: Template) => void;
  style?: React.CSSProperties;
}) {
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const catName = useCategoryName();

  const items: DropdownMenuItem[] = [
    {
      label: 'Bearbeiten',
      icon: <UiIcon name="edit" size={14} />,
      onClick: () => onEdit(tpl),
    },
    {
      label: 'Löschen',
      icon: <UiIcon name="trash" size={14} />,
      onClick: () => onDelete(tpl),
      danger: true,
      separator: true,
    },
  ];

  return (
    <div className={styles.card} style={style} onClick={() => onUse(tpl)}>
      <div className={styles.cardName}>{tpl.name || tpl.slug}</div>

      {tpl.description && <div className={styles.cardDesc}>{tpl.description}</div>}

      {/* Meta badges: category, locked count */}
      <div className={styles.cardMeta}>
        {tpl.category && <Badge title={unknownCategoryTitle(catName(tpl.category), tpl.category)}>{catName(tpl.category)}</Badge>}
        {isOutdated(tpl) && (
          <Badge variant={getStatusVariant('Veraltet')} title={tpl.catalog_issues?.map(issueReason).join('\n')}>Veraltet</Badge>
        )}
        {tpl.locked_fields && tpl.locked_fields.length > 0 && (
          <Badge variant="info">{tpl.locked_fields.length} gesperrt</Badge>
        )}
      </div>

      {/* Context menu */}
      <div>
        <Button
          ref={menuBtnRef}
          variant="ghost"
          size="iconSm"
          className={styles.cardMenuBtn}
          title="Aktionen"
          aria-label="Aktionen"
          onClick={(e) => {
            e.stopPropagation();
            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
            setMenuPos(menuPos ? null : { top: rect.bottom + 4, right: window.innerWidth - rect.right });
          }}
        ><UiIcon name="more" size={14} /></Button>
        {menuPos && (
          <DropdownMenu items={items} pos={menuPos} anchorRef={menuBtnRef} onClose={() => setMenuPos(null)} />
        )}
      </div>
    </div>
  );
}
