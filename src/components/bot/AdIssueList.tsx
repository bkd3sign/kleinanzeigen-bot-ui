'use client';

import { Fragment, useMemo } from 'react';
import Link from 'next/link';
import type { AdIssue } from '@/types/bot';
import { groupAdIssues } from '@/lib/bot/ad-issue-groups';
import { adEditHref } from '@/lib/ads/links';
import { ShowMoreList } from '@/components/ui';
import styles from './AdIssueList.module.scss';

// Keeps the "Mögliche Ursache" banner a few lines tall however many ads failed.
const ADS_SHOWN = 3;
const CAUSES_SHOWN = 2;

interface AdIssueListProps {
  issues: AdIssue[];
  jobId: string;
  /** Link the ads into the editor (the job ran in the viewer's own workspace). */
  linkable: boolean;
  /** Called when a link is followed, so the dialog can close. */
  onNavigate?: () => void;
}

/** Skipped ads grouped by cause: one line per cause, its ads below as editor links. */
export function AdIssueList({ issues, jobId, linkable, onNavigate }: AdIssueListProps) {
  const groups = useMemo(() => groupAdIssues(issues), [issues]);
  const separator = <span className={styles.sep} aria-hidden="true">·</span>;

  return (
    <div className={styles.list}>
      <ShowMoreList
        items={groups}
        initial={CAUSES_SHOWN}
        control="link"
        moreLabel={(hidden) => `+ ${hidden} weitere ${hidden === 1 ? 'Ursache' : 'Ursachen'}`}
      >
        {(shownGroups) => shownGroups.map((group) => (
          <div key={group.cause} className={styles.cause}>
            <span className={styles.causeText}>{group.cause}</span>
            {group.issues.length > 1 && <span className={styles.count}> ({group.issues.length})</span>}
            <div className={styles.ads}>
              <ShowMoreList items={group.issues} initial={ADS_SHOWN} control="link" separator={separator} moreLabel={(hidden) => `+ ${hidden} weitere`}>
                {(ads) => ads.map((issue, i) => (
                  <Fragment key={issue.file ?? (issue.id !== undefined ? `id:${issue.id}` : `${issue.title}:${i}`)}>
                    {i > 0 && separator}
                    {linkable && issue.file ? (
                      <Link href={adEditHref(issue.file, jobId)} className={styles.ad} title={issue.title} onClick={onNavigate}>
                        {issue.title}
                      </Link>
                    ) : (
                      <span className={styles.adPlain} title={issue.title}>{issue.title}</span>
                    )}
                  </Fragment>
                ))}
              </ShowMoreList>
            </div>
          </div>
        ))}
      </ShowMoreList>
    </div>
  );
}
