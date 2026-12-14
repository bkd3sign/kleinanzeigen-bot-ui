'use client';

import { Fragment, useCallback, useMemo, useState } from 'react';
import { Modal, Button, Input, Select, Toggle, ChoiceList, ChoiceItem, UiIcon, useToast } from '@/components/ui';
import { api } from '@/lib/api/client';
import { confirmAllAdsBotCommand, confirmExtendFees, confirmOutdatedRun } from '@/lib/ads/confirmations';
import { BOT_COMMAND_GROUPS, type BotCommand } from '@/lib/bot/commands';
import { useUnsupportedCommandGuard } from '@/lib/bot/outdated-guard';
import { usePublishWithQuota, reportPublishOutcome } from '@/hooks/usePublishWithQuota';
import type { Job } from '@/types/bot';
import styles from './BotCommandsModal.module.scss';

interface BotCommandsModalProps {
  open: boolean;
  onClose: () => void;
}

export function BotCommandsModal({ open, onClose }: BotCommandsModalProps) {
  const { toast } = useToast();
  const guard = useUnsupportedCommandGuard();
  const publishWithQuota = usePublishWithQuota();
  const groups = useMemo(() => BOT_COMMAND_GROUPS, []);
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [activeCmd, setActiveCmd] = useState<BotCommand | null>(null);
  const [optValues, setOptValues] = useState<Record<string, string | boolean>>({});
  const [customInput, setCustomInput] = useState('');
  const [running, setRunning] = useState(false);

  const selectCommand = useCallback((cmd: BotCommand) => {
    setActiveCmd(cmd);
    const defaults: Record<string, string | boolean> = {};
    for (const opt of cmd.options) {
      if (opt.type === 'checkbox') defaults[opt.name] = false;
      if (opt.type === 'select_or_custom') defaults[opt.name] = opt.default ?? '';
    }
    setOptValues(defaults);
    setCustomInput('');
  }, []);

  const handleExecute = useCallback(async () => {
    if (!activeCmd) return;
    // Newer bot commands: the entry stays visible, the click shows the „Bot veraltet“ modal.
    if (activeCmd.requiresSupport && !(await guard(activeCmd.id, activeCmd.title))) return;
    const payload: Record<string, unknown> = {};
    for (const opt of activeCmd.options) {
      const val = optValues[opt.name];
      if (opt.type === 'checkbox') {
        if (val) payload[opt.name] = true;
      } else if (opt.type === 'select_or_custom') {
        payload[opt.name] = val === '__custom__' ? customInput : val;
      }
    }
    // A chosen option value may need a newer bot feature (e.g. download's „drafts“): gate it like the command itself.
    for (const opt of activeCmd.options) {
      const needed = opt.choiceFeatures?.[String(payload[opt.name])];
      if (needed && !(await guard.feature(needed, String(payload[opt.name])))) return;
    }
    // Always run verbose
    payload.verbose = true;
    // Running (spinner, no double start) from the click on: the dialogs and the list check come first.
    setRunning(true);
    try {
      if (!(await confirmAllAdsBotCommand(activeCmd.id, payload.ads)) || !(await confirmOutdatedRun(activeCmd.id, payload.ads))) return;
      const run = await confirmExtendFees(activeCmd.id, payload);
      if (!run) return;
      if (activeCmd.method === 'GET') {
        const result = await api.get<{ output?: string }>(activeCmd.endpoint);
        toast('success', result.output ?? 'OK');
      } else if (activeCmd.id === 'publish') {
        // The quota dialog sits between the confirmations above and the request; declining it starts nothing.
        const outcome = await publishWithQuota({ ads: String(payload.ads ?? 'due'), body: payload });
        reportPublishOutcome(toast, outcome, `${activeCmd.title} gestartet`);
        // Declining a dialog keeps it open; ads that only queued close it too.
        if (outcome.status === 'cancelled' || outcome.status === 'draft') return;
      } else {
        await api.post<Job>(activeCmd.endpoint, run);
        toast('success', `${activeCmd.title} gestartet`);
      }
      onClose();
    } catch (err) {
      toast('error', (err as Error).message);
    } finally {
      setRunning(false);
    }
  }, [activeCmd, optValues, customInput, guard, toast, onClose, publishWithQuota]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Bot-Befehle"
      description="Befehle des Bots manuell ausführen."
      icon={<UiIcon name="terminal" size={null} />}
    >
      <ChoiceList>
        {groups.map((group) => {
          const isOpen = openGroup === group.title;
          return (
            <Fragment key={group.title}>
              <ChoiceItem
                active={isOpen}
                onClick={() => { setOpenGroup(isOpen ? null : group.title); setActiveCmd(null); }}
                icon={<UiIcon paths={group.icon} size={null} />}
                title={group.title}
                description={group.commands.map((c) => c.title).join(', ')}
              />

              {isOpen && (
                <div className={styles.groupBody}>
                  <ChoiceList>
                    {group.commands.map((cmd) => (
                      <ChoiceItem
                        key={cmd.id}
                        active={activeCmd?.id === cmd.id}
                        onClick={() => selectCommand(cmd)}
                        icon={<UiIcon paths={cmd.icon} size={null} />}
                        title={cmd.title}
                        description={cmd.description}
                      />
                    ))}
                  </ChoiceList>

                  {activeCmd && (
                    <>
                      {activeCmd.options.filter((o) => o.type === 'select_or_custom').map((opt) => (
                        <Fragment key={opt.name}>
                          <Select
                            value={String(optValues[opt.name] ?? '')}
                            onChange={(e) => setOptValues((p) => ({ ...p, [opt.name]: e.target.value }))}
                            options={[
                              ...(opt.choices ?? []).map((c) => ({ value: c, label: c })),
                              { value: '__custom__', label: 'Benutzerdefiniert…' },
                            ]}
                          />
                          {optValues[opt.name] === '__custom__' && (
                            <Input
                              placeholder={opt.customPlaceholder}
                              value={customInput}
                              onChange={(e) => setCustomInput(e.target.value)}
                            />
                          )}
                        </Fragment>
                      ))}
                      {activeCmd.options.filter((o) => o.type === 'checkbox').map((opt) => (
                        <Toggle
                          key={opt.name}
                          label={opt.label}
                          checked={!!optValues[opt.name]}
                          onChange={(checked) => setOptValues((p) => ({ ...p, [opt.name]: checked }))}
                        />
                      ))}

                      <div>
                        <Button variant="primary" size="sm" onClick={handleExecute} loading={running}>
                          Ausführen
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </Fragment>
          );
        })}
      </ChoiceList>
    </Modal>
  );
}
