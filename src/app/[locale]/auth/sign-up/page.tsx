'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import PasswordlessAuthForm from '@/components/auth/PasswordlessAuthForm';

// Sign-up IS sign-in now: passwordless accounts are created on first
// sign-in (same email = same account, including pre-migration Neon Auth
// accounts, whose ids are adopted by email). This page differs from
// sign-in only in copy.
function SignUpInner() {
  const searchParams = useSearchParams();
  const callbackUrl = searchParams.get('callbackUrl') || '/';
  return <PasswordlessAuthForm mode="sign-up" callbackUrl={callbackUrl} />;
}

export default function SignUpPage() {
  return (
    <Suspense>
      <SignUpInner />
    </Suspense>
  );
}
