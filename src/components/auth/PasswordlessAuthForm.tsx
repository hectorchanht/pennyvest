'use client';

// Passwordless sign-in/sign-up — the Dawn standard flow, one component for
// both doors (an account is created on first sign-in, so the two pages
// differ only in copy):
//   1. Enter email → the server emails ONE message with a sign-in BUTTON
//      link and a 6-digit CODE (one intent, mutual burn, 15 minutes).
//   2. Either click the button (signs in the browser) or type the code
//      HERE (signs in this context — the path that reaches the
//      home-screen web app, whose cookie jar the browser link can't).
// Passwords are retired: there is no password field anywhere anymore.
//
// Controls are Astryx (fleet optimization wave, step 3): TextInput/Button
// inside AstryxScope subtrees. Astryx isDisabled is aria-only, so the
// submit handlers keep outcome guards (loading / code-length) — the same
// contract the native `disabled` attributes enforced before.

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, TextInput } from '@astryxdesign/core';
import { authClient } from '@/lib/auth/client';
import { Link } from '@/i18n/navigation';
import AstryxScope from '@/components/astryx/AstryxScope';

export default function PasswordlessAuthForm({
  mode,
  callbackUrl,
}: {
  mode: 'sign-in' | 'sign-up';
  callbackUrl: string;
}) {
  const t = useTranslations('auth');
  const [phase, setPhase] = useState<'email' | 'sent'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const callbackQs =
    callbackUrl !== '/' ? `?callbackUrl=${encodeURIComponent(callbackUrl)}` : '';

  async function handleEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading || !email.trim()) return;
    setError('');
    setLoading(true);
    try {
      const result = await authClient.requestLink(email);
      if (result === 'ok') {
        setPhase('sent');
      } else if (result === 'rate-limited') {
        setError(t('rateLimited'));
      } else if (result === 'invalid-email') {
        setError(t('invalidEmail'));
      } else {
        setError(t('genericError'));
      }
    } catch {
      setError(t('genericError'));
    }
    setLoading(false);
  }

  async function handleCodeSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading || code.length !== 6) return;
    setError('');
    setLoading(true);
    try {
      const result = await authClient.verifyCode(email, code);
      if (result === 'ok') {
        window.location.href = callbackUrl;
        return;
      }
      if (result === 'too-many-attempts') setError(t('tooManyAttempts'));
      else if (result === 'rate-limited') setError(t('rateLimited'));
      else if (result === 'invalid' || result === 'invalid-code') setError(t('invalidCode'));
      else setError(t('genericError'));
    } catch {
      setError(t('genericError'));
    }
    setLoading(false);
  }

  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center">
          <h1 className="text-2xl font-bold text-text-primary">
            {phase === 'sent'
              ? t('checkEmailTitle')
              : mode === 'sign-in'
                ? t('signInTitle')
                : t('signUpTitle')}
          </h1>
          <p className="mt-2 text-sm text-text-secondary">
            {phase === 'sent'
              ? t('checkEmailBody', { email })
              : mode === 'sign-in'
                ? t('signInSubtitle')
                : t('signUpSubtitle')}
          </p>
        </div>

        {error && (
          <div className="rounded-lg bg-red-500/10 px-4 py-3 text-sm text-red-400">{error}</div>
        )}

        {phase === 'email' ? (
          <form onSubmit={handleEmailSubmit} className="space-y-4">
            <AstryxScope className="space-y-4">
              <TextInput
                label={t('emailLabel')}
                size="lg"
                type="email"
                value={email}
                onChange={(v) => setEmail(v)}
                isRequired
                placeholder={t('emailPlaceholder')}
                width="100%"
              />
              <Button
                type="submit"
                variant="primary"
                size="lg"
                width="100%"
                label={loading ? t('sendingCode') : t('sendCode')}
                isDisabled={loading}
                isLoading={loading}
              />
            </AstryxScope>
            <p className="text-center text-xs leading-relaxed text-text-muted">
              {t('passwordlessNote')}
              {mode === 'sign-up' ? ` ${t('signUpNote')}` : ''}
            </p>
          </form>
        ) : (
          <form onSubmit={handleCodeSubmit} className="space-y-4">
            <AstryxScope className="space-y-4">
              <TextInput
                label={t('codeLabel')}
                size="lg"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
                isRequired
                placeholder={t('codePlaceholder')}
                width="100%"
              />
              <Button
                type="submit"
                variant="primary"
                size="lg"
                width="100%"
                label={loading ? t('verifying') : t('verifyCode')}
                isDisabled={loading || code.length !== 6}
                isLoading={loading}
              />
            </AstryxScope>
            <p className="text-center text-xs leading-relaxed text-text-muted">
              {t('homeScreenNote')}
            </p>
            <AstryxScope className="flex items-center justify-between">
              <Button
                variant="ghost"
                size="sm"
                label={t('changeEmail')}
                onClick={() => {
                  setPhase('email');
                  setCode('');
                  setError('');
                }}
              />
              <Button
                variant="ghost"
                size="sm"
                label={t('resendCode')}
                isDisabled={loading}
                onClick={async () => {
                  if (loading) return;
                  setError('');
                  setLoading(true);
                  const result = await authClient.requestLink(email).catch(() => 'error' as const);
                  if (result === 'rate-limited') setError(t('rateLimited'));
                  else if (result !== 'ok') setError(t('genericError'));
                  setLoading(false);
                }}
              />
            </AstryxScope>
          </form>
        )}

        <p className="text-center text-sm text-text-secondary">
          {mode === 'sign-in' ? (
            <>
              {t('noAccount')}{' '}
              <Link href={`/auth/sign-up${callbackQs}`} className="text-brand-green hover:underline">
                {t('signUp')}
              </Link>
            </>
          ) : (
            <>
              {t('hasAccount')}{' '}
              <Link href={`/auth/sign-in${callbackQs}`} className="text-brand-green hover:underline">
                {t('signIn')}
              </Link>
            </>
          )}
        </p>
      </div>
    </div>
  );
}
