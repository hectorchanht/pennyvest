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

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { authClient } from '@/lib/auth/client';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';

const inputCls =
  'w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus:border-brand-green focus:outline-none focus:ring-1 focus:ring-brand-green';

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
            <div className="space-y-2">
              <label htmlFor="email" className="text-sm font-medium text-text-secondary">
                {t('emailLabel')}
              </label>
              <input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className={inputCls}
                placeholder={t('emailPlaceholder')}
              />
            </div>
            <Button
              type="submit"
              disabled={loading}
              className="w-full bg-brand-green text-black hover:bg-brand-green/90"
              size="lg"
            >
              {loading ? t('sendingCode') : t('sendCode')}
            </Button>
            <p className="text-center text-xs leading-relaxed text-text-muted">
              {t('passwordlessNote')}
              {mode === 'sign-up' ? ` ${t('signUpNote')}` : ''}
            </p>
          </form>
        ) : (
          <form onSubmit={handleCodeSubmit} className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="code" className="text-sm font-medium text-text-secondary">
                {t('codeLabel')}
              </label>
              <input
                id="code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                required
                className={`${inputCls} text-center text-lg font-bold tracking-[0.35em]`}
                placeholder={t('codePlaceholder')}
              />
            </div>
            <Button
              type="submit"
              disabled={loading || code.length !== 6}
              className="w-full bg-brand-green text-black hover:bg-brand-green/90"
              size="lg"
            >
              {loading ? t('verifying') : t('verifyCode')}
            </Button>
            <p className="text-center text-xs leading-relaxed text-text-muted">
              {t('homeScreenNote')}
            </p>
            <div className="flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => {
                  setPhase('email');
                  setCode('');
                  setError('');
                }}
                className="text-text-secondary hover:text-text-primary"
              >
                {t('changeEmail')}
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={async () => {
                  setError('');
                  setLoading(true);
                  const result = await authClient.requestLink(email).catch(() => 'error' as const);
                  if (result === 'rate-limited') setError(t('rateLimited'));
                  else if (result !== 'ok') setError(t('genericError'));
                  setLoading(false);
                }}
                className="text-brand-green hover:underline"
              >
                {t('resendCode')}
              </button>
            </div>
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
