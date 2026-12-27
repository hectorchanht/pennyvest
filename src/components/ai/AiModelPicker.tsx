'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { RotateCcw } from 'lucide-react';
import { Button, Selector, Spinner, TextInput } from '@astryxdesign/core';
import AstryxScope from '@/components/astryx/AstryxScope';
import { FREE_MODELS, isApiKey, isModelId, type AiPickErrorCode } from '@/lib/ai/models';
import { parseSettings, saveAiSettings, useStoredAiSettings, type AiSettings } from '@/lib/ai/pick-store';
import type { AiAnswerStatus } from '@/lib/ai/use-ai-answer';

/**
 * Picks the model behind the AI answer it sits next to. The pick is shared by
 * every AI answer in the app and kept in this browser.
 */
export default function AiModelPicker({
  status,
  code,
  onRetry,
}: {
  status: AiAnswerStatus;
  code: AiPickErrorCode | null;
  onRetry: () => void;
}) {
  const t = useTranslations('aiModel');
  const stored = useStoredAiSettings();
  const settings = parseSettings(stored);
  const [formOpen, setFormOpen] = useState(false);
  const showForm = formOpen || settings.mode === 'own';
  const value = showForm ? 'own' : settings.mode === 'free' ? settings.free : 'auto';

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
            options={[
              { value: 'auto', label: t('auto') },
              ...FREE_MODELS.map((m) => ({ value: m.id as string, label: t('free', { name: m.name }) })),
              { value: 'own', label: t('own') },
            ]}
          />
        </AstryxScope>
        <div role="status" className="flex min-h-8 items-center gap-2 self-end text-xs text-text-secondary">
          {status === 'loading' && (
            <AstryxScope>
              <Spinner size="sm" aria-label={t('answering')} />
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
