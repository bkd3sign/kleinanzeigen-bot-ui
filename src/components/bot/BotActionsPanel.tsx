'use client';

import { useCallback, useMemo, useState } from 'react';
import { api } from '@/lib/api/client';
import { confirmAllAdsBotCommand, confirmExtendFees, confirmOutdatedRun } from '@/lib/ads/confirmations';
import { BOT_COMMAND_GROUPS, VERBOSE_OPTION, type BotCommand, type BotCommandGroup, type BotCommandOption } from '@/lib/bot/commands';
import { useUnsupportedCommandGuard } from '@/lib/bot/outdated-guard';
import { usePublishWithQuota, reportPublishOutcome } from '@/hooks/usePublishWithQuota';
import { Button, Badge, Chip, ChipRow, Input, Select, UiIcon, useToast, type UiIconName } from '@/components/ui';
import styles from './BotActionsPanel.module.scss';

// The panel offers verbose as an explicit checkbox (the modal always sends it).
function panelOptions(cmd: BotCommand): BotCommandOption[] {
  return cmd.verbose ? [...cmd.options, VERBOSE_OPTION] : cmd.options;
}

const GROUP_ICON_NAME = { file: 'save', check: 'checkCircle', terminal: 'terminal' } as const satisfies Record<BotCommandGroup['kind'], UiIconName>;

// Icons for group headers
function GroupIcon({ type }: { type: BotCommandGroup['kind'] }) {
  return <UiIcon name={GROUP_ICON_NAME[type]} />;
}

export function BotActionsPanel() {
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [activeCommand, setActiveCommand] = useState<string | null>(null);
  const [running, setRunning] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<{ type: 'success' | 'error' | 'output'; text: string } | null>(null);
  const { toast } = useToast();
  const guard = useUnsupportedCommandGuard();
  const publishWithQuota = usePublishWithQuota();
  // Every command stays visible; the execute handler gates on the installed binary.
  const groups = useMemo(() => BOT_COMMAND_GROUPS, []);

  const handleGroupClick = useCallback((title: string) => {
    setOpenGroup((prev) => (prev === title ? null : title));
    setActiveCommand(null);
    setResult(null);
  }, []);

  const handleCommandClick = useCallback((cmdId: string) => {
    setActiveCommand((prev) => (prev === cmdId ? null : cmdId));
    setResult(null);
  }, []);

  const executeCommand = useCallback(
    async (cmd: BotCommand, options: Record<string, unknown>) => {
      // Newer bot commands: the entry stays visible, the click shows the „Bot veraltet“ modal.
      if (cmd.requiresSupport && !(await guard(cmd.id, cmd.title))) return;
      // A chosen option value may need a newer bot feature (e.g. download's „drafts“): gate it like the command itself.
      for (const opt of cmd.options) {
        const needed = opt.choiceFeatures?.[String(options[opt.name])];
        if (needed && !(await guard.feature(needed, String(options[opt.name])))) return;
      }
      setRunning((prev) => new Set(prev).add(cmd.id));
      try {
        if (!(await confirmAllAdsBotCommand(cmd.id, options.ads)) || !(await confirmOutdatedRun(cmd.id, options.ads))) return;
        const run = await confirmExtendFees(cmd.id, options);
        if (!run) return;
        setResult(null);
        let data: Record<string, unknown>;
        if (cmd.method === 'GET') {
          data = await api.get(cmd.endpoint);
        } else if (cmd.id === 'publish') {
          // The quota dialog sits between the confirmations above and the request; declining it starts nothing.
          const outcome = await publishWithQuota({ ads: String(options.ads ?? 'due'), body: options });
          reportPublishOutcome(toast, outcome, 'Veröffentlichung gestartet');
          if (outcome.status !== 'started') return;
          data = { job_id: outcome.job.job_id };
        } else {
          data = await api.post(cmd.endpoint, run);
        }

        if (cmd.method === 'GET') {
          const output = (data as { output?: string }).output ?? JSON.stringify(data, null, 2);
          setResult({ type: 'output', text: output });
        } else {
          const jobId = (data as { job_id?: string }).job_id ?? '';
          setResult({ type: 'success', text: `Gestartet: ${jobId}` });
          if (cmd.id !== 'publish') toast('success', `Job gestartet: ${jobId}`);
        }
      } catch (err) {
        const message = (err as Error).message;
        setResult({ type: 'error', text: `Fehler: ${message}` });
        toast('error', message);
      } finally {
        setRunning((prev) => {
          const next = new Set(prev);
          next.delete(cmd.id);
          return next;
        });
      }
    },
    [guard, toast, publishWithQuota],
  );

  return (
    <div className={styles.panel}>
      {groups.map((group) => {
        const isOpen = openGroup === group.title;
        return (
          <div key={group.title} className={styles.group}>
            <Button
              variant="bare"
              className={styles.groupHeader}
              onClick={() => handleGroupClick(group.title)}
            >
              <span className={styles.groupHeaderLeft}>
                <GroupIcon type={group.kind} />
                {group.title}
              </span>
              <UiIcon
                name="caretDownPoly"
                strokeLinecap={null}
                strokeLinejoin={null}
                className={`${styles.groupChevron} ${isOpen ? styles.groupChevronOpen : ''}`}
              />
            </Button>

            {isOpen && (
              <div className={styles.groupBody}>
                <ChipRow className={styles.commandBtns}>
                  {group.commands.map((cmd) => (
                    <Chip
                      key={cmd.id}
                      active={activeCommand === cmd.id}
                      onClick={() => handleCommandClick(cmd.id)}
                    >
                      {cmd.title}
                    </Chip>
                  ))}
                </ChipRow>

                {activeCommand && (
                  <CommandDetail
                    command={group.commands.find((c) => c.id === activeCommand)!}
                    isRunning={running.has(activeCommand)}
                    result={result}
                    onExecute={executeCommand}
                  />
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function CommandDetail({
  command,
  isRunning,
  result,
  onExecute,
}: {
  command: BotCommand;
  isRunning: boolean;
  result: { type: 'success' | 'error' | 'output'; text: string } | null;
  onExecute: (cmd: BotCommand, opts: Record<string, unknown>) => void;
}) {
  const [options, setOptions] = useState<Record<string, unknown>>(() => {
    const defaults: Record<string, unknown> = {};
    for (const opt of panelOptions(command)) {
      if (opt.type === 'checkbox') defaults[opt.name] = false;
      // `__custom__` as default opens the free field at once (no preset value is sent)
      if (opt.type === 'select_or_custom' && opt.default && opt.default !== '__custom__') {
        defaults[opt.name] = opt.default;
      }
    }
    return defaults;
  });

  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  const [showCustom, setShowCustom] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(panelOptions(command).filter((opt) => opt.default === '__custom__').map((opt) => [opt.name, true])));

  return (
    <div className={styles.commandDetail}>
      <p className={styles.commandDesc}>{command.description}</p>

      {panelOptions(command).length > 0 && (
        <div className={styles.optsRow}>
          {panelOptions(command).map((opt) => {
            if (opt.type === 'checkbox') {
              return (
                <label key={opt.name} className={styles.checkRow}>
                  <input
                    type="checkbox"
                    checked={!!options[opt.name]}
                    onChange={(e) =>
                      setOptions((prev) => ({ ...prev, [opt.name]: e.target.checked }))
                    }
                  />
                  <span>{opt.label}</span>
                </label>
              );
            }
            if (opt.type === 'select_or_custom') {
              return (
                <span key={opt.name} className={styles.selectOpt}>
                  <Select
                    compact
                    className={styles.optSelect}
                    title={opt.label}
                    aria-label={opt.label}
                    value={showCustom[opt.name] ? '__custom__' : String(options[opt.name] ?? '')}
                    onChange={(e) => {
                      if (e.target.value === '__custom__') {
                        setShowCustom((prev) => ({ ...prev, [opt.name]: true }));
                      } else {
                        setShowCustom((prev) => ({ ...prev, [opt.name]: false }));
                        setOptions((prev) => ({ ...prev, [opt.name]: e.target.value }));
                      }
                    }}
                    options={[
                      ...(opt.choices ?? []).map((c) => ({ value: c, label: c })),
                      { value: '__custom__', label: 'Benutzerdefiniert…' },
                    ]}
                  />
                  {showCustom[opt.name] && (
                    <Input
                      compact
                      type="text"
                      placeholder={opt.customPlaceholder ?? ''}
                      value={customValues[opt.name] ?? ''}
                      onChange={(e) => {
                        setCustomValues((prev) => ({ ...prev, [opt.name]: e.target.value }));
                        setOptions((prev) => ({ ...prev, [opt.name]: e.target.value }));
                      }}
                      className={styles.customInput}
                    />
                  )}
                </span>
              );
            }
            return null;
          })}
        </div>
      )}

      {/* Status area */}
      <div className={styles.statusArea}>
        {result && result.type === 'success' && (
          <Badge variant="success">{result.text}</Badge>
        )}
        {result && result.type === 'error' && (
          <Badge variant="danger">{result.text}</Badge>
        )}
        {result && result.type === 'output' && (
          <div className={styles.resultBox}>{result.text}</div>
        )}
      </div>

      <Button
        variant="primary"
        size="sm"
        loading={isRunning}
        disabled={isRunning}
        onClick={() => onExecute(command, options)}
      >
        {command.method === 'GET' ? 'Abfragen' : 'Ausführen'}
      </Button>
    </div>
  );
}
