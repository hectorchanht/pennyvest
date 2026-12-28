'use client';

import { useEffect, useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { RotateCcw } from 'lucide-react';
import { Button, Selector, Spinner, TextInput } from '@astryxdesign/core';
import AstryxScope from '@/components/astryx/AstryxScope';
import { isApiKey, isModelId, type AiPickErrorCode, type SiteProvider } from '@/lib/ai/models';
import { parseSettings, saveAiSettings, useStoredAiSettings, type AiSettings } from '@/lib/ai/pick-store';
import type { AiAnswerStatus } from '@/lib/ai/use-ai-answer';
import { isDropped, useSiteModels } from '@/lib/ai/use-site-models';

const PROVIDER_NAMES: Record<SiteProvider, string> = { openrouter: 'OpenRouter', 'workers-ai': 'Cloudflare' };

/**
 * Picks the model behind the AI answer it sits next to. The pick is shared by
 * every AI answer in the app and kept in this browser. The models on offer are
 * what each provider lists now.
 */
export default function AiModelPicker({
  status,
  code,
  detail,
  onRetry,
}: {
  status: AiAnswerStatus;
  code: AiPickErrorCode | null;
  /** The provider's own words. */
  detail: string | null;
  onRetry: () => void;
}) {
  const t = useTranslations('aiModel');
  const stored = useStoredAiSettings();
  const settings = parseSettings(stored);
  const { lists, loading: listLoading, error: listError, retry: retryLists } = useSiteModels();
  const [formOpen, setFormOpen] = useState(false);
  const showForm = formOpen || settings.mode === 'own';
  const value = showForm ? 'own' : settings.mode === 'free' ? settings.free : 'auto';

  // A saved pick the provider has retired goes back to the default.
  const dropped = settings.mode === 'free' && isDropped(settings.free, lists);
  useEffect(() => {
    if (dropped) saveAiSettings({ ...parseSettings(stored), mode: 'auto' });
  }, [dropped, stored]);

  const listed = lists.some((l) => l.models.some((m) => m.id === settings.free));
  const failedLists = listError
    ? [{ name: 'PennyVest', error: listError }]
    : lists.flatMap((l) => (l.error ? [{ name: PROVIDER_NAMES[l.provider], error: l.error }] : []));

  function choose(next: string) {
    if (next === 'own') {
      setFormOpen(true);
      // A model and key saved earlier run at once; otherwise the form asks for them first.
      if (isModelId(settings.ownModel) && isApiKey(settings.ownKey)) saveAiSettings({ ...settings, mode: 'own' });
      return;
    }
    setFormOpen(false);
    saveAiSettings(next === 'auto' ? { ...settings, mode: 'auto' } : { ...settings, mode: 'free', free: next });
  }

  return (
    <div className="mb-4 space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <AstryxScope className="w-full sm:w-72">
          <Selector
            label={t('label')}
            size="sm"
            value={value}
            onChange={choose}
            hasSearch
            searchPlaceholder={t('search')}
            emptySearchText={t('noMatch')}
            options={[
              { value: 'auto', label: t('auto') },
              { value: 'own', label: t('own') },
              // Shown while the list loads or when it failed: the pick is still the one in use.
              ...(value === settings.free && !listed ? [{ value, label: value }] : []),
              ...(listLoading && lists.length === 0
                ? [{ value: '', label: t('listLoading'), disabled: true, icon: <Spinner size="sm" aria-hidden /> }]
                : []),
              ...lists
                .filter((l) => l.models.length > 0)
                .map((l) => ({
                  type: 'section' as const,
                  title: t(`providers.${l.provider}`),
                  options: l.models.map((m) => ({ value: m.id, label: m.name })),
                })),
            ]}
          />
        </AstryxScope>
        <div role="status" className="flex min-h-8 items-center gap-2 self-end text-xs text-text-secondary">
          {status === 'loading' && (
            <AstryxScope>
              <Spinner size="sm" aria-label={t('answering')} />
            </AstryxScope>
          )}
          {status !== 'loading' && listLoading && (
            <AstryxScope>
              <Spinner size="sm" aria-label={t('listLoading')} />
            </AstryxScope>
          )}
          {status === 'error' && (
            <>
              <span>{t(`errors.${code ?? 'failed'}`)}</span>
              <AstryxScope>
                <Button
                  variant="ghost"
                  size="sm"
                  label={t('retry')}
                  icon={<RotateCcw className="size-3.5" />}
                  onClick={onRetry}
                />
              </AstryxScope>
            </>
          )}
        </div>
      </div>
      {status === 'error' && detail && (
        <p className="max-w-prose text-xs leading-relaxed text-text-secondary [overflow-wrap:anywhere]">
          {t('reported', { message: detail })}
        </p>
      )}
      {!listLoading && failedLists.length > 0 && (
        <div role="alert" className="max-w-prose space-y-1 text-xs leading-relaxed text-text-secondary">
          {failedLists.map((list) => (
            <p key={list.name} className="[overflow-wrap:anywhere]">
              {t('listFailed', { provider: list.name })} {list.error}
            </p>
          ))}
          <AstryxScope className="-ml-3">
            <Button
              variant="ghost"
              size="sm"
              label={t('listRetry')}
              icon={<RotateCcw className="size-3.5" />}
              onClick={retryLists}
            />
          </AstryxScope>
        </div>
      )}
      {showForm && (
        <OwnModelForm
          key={stored}
          settings={settings}
          busy={settings.mode === 'own' && status === 'loading'}
          onForget={() => {
            setFormOpen(false);
            saveAiSettings({ ...settings, mode: 'auto', ownModel: '', ownKey: '' });
          }}
        />
      )}
    </div>
  );
}

function OwnModelForm({
  settings,
  busy,
  onForget,
}: {
  settings: AiSettings;
  busy: boolean;
  onForget: () => void;
}) {
  const t = useTranslations('aiModel');
  const noteId = useId();
  const [model, setModel] = useState(settings.ownModel);
  const [key, setKey] = useState(settings.ownKey);
  const [checked, setChecked] = useState(false);
  const badModel = !isModelId(model.trim());
  const badKey = !isApiKey(key.trim());

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setChecked(true);
    if (badModel || badKey) return;
    saveAiSettings({ ...settings, mode: 'own', ownModel: model.trim(), ownKey: key.trim() });
  }

  return (
    <form onSubmit={submit} aria-describedby={noteId} className="space-y-3">
      <AstryxScope className="grid gap-3 sm:grid-cols-2">
        <TextInput
          label={t('modelLabel')}
          size="sm"
          value={model}
          onChange={setModel}
          placeholder="vendor/model"
          hasSpellCheck={false}
          autoComplete="off"
          width="100%"
          status={checked && badModel ? { type: 'error', message: t('badModel') } : undefined}
        />
        <TextInput
          label={t('keyLabel')}
          size="sm"
          type="password"
          value={key}
          onChange={setKey}
          placeholder="sk-or-…"
          autoComplete="off"
          width="100%"
          status={checked && badKey ? { type: 'error', message: t('badKey') } : undefined}
        />
      </AstryxScope>
      <p id={noteId} className="max-w-prose text-xs leading-relaxed text-text-secondary">
        {t('keyNote')}
      </p>
      <AstryxScope className="flex flex-wrap gap-2">
        <Button type="submit" variant="secondary" size="sm" label={t('use')} isDisabled={busy} isLoading={busy} />
        {settings.ownKey && <Button variant="ghost" size="sm" label={t('forget')} onClick={onForget} />}
      </AstryxScope>
    </form>
  );
}
