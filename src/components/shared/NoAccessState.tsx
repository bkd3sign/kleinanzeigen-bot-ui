import { EmptyState, PageContainer, UiIcon } from '@/components/ui';

/** Shown instead of an admin-only page for other roles. */
export function NoAccessState({ message }: { message: string }) {
  return (
    <PageContainer width="subpage">
      <EmptyState
        icon={<UiIcon name="lock" size={null} strokeWidth={1.75} />}
        title="Kein Zugriff"
        message={message}
      />
    </PageContainer>
  );
}
