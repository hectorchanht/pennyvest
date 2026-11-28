'use client';

// Magic-link landing: the email BUTTON lands here with ?token=. The token
// is redeemed by POST (never by the GET itself), so a mail scanner's
// prefetch can't burn the single-use intent. On success the session
// cookie is set by /api/auth/verify and we go home; on failure the copy
// says why in the only two ways it can fail (expired / already used) and
// offers a fresh link.

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { authClient } from '@/lib/auth/client';
import { Link } from '@/i18n/navigation';

function MagicInner() {
  const t = useTranslations('auth');
  const searchParams = useSearchParams();
  const token = searchParams.get('token') || '';
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      if (!token) {
        setFailed(true);
        return;
      }
      const result = await authClient.verify(token);
      if (!live) return;
      if (result.ok) {
        window.location.href = '/';
      } else {
        setFailed(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [token]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4">
      <div className="w-full max-w-sm space-y-4 text-center">
        {failed ? (
          <>
            <h1 className="text-2xl font-bold text-text-primary">{t('magicFailedTitle')}</h1>
            <p className="text-sm text-text-secondary">{t('magicFailedBody')}</p>
            <Link href="/auth/sign-in" className="inline-block text-sm font-medium text-brand-green hover:underline">
              {t('requestNewLink')}
            </Link>
          </>
        ) : (
          <p className="text-sm text-text-secondary">{t('magicVerifying')}</p>
        )}
      </div>
    </div>
  );
}

export default function MagicPage() {
  return (
    <Suspense>
      <MagicInner />
    </Suspense>
  );
}
