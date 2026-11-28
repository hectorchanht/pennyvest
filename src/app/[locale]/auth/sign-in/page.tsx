'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import PasswordlessAuthForm from '@/components/auth/PasswordlessAuthForm';

function SignInInner() {
  const searchParams = useSearchParams();
  const callbackUrl = searchParams.get('callbackUrl') || '/';
  return <PasswordlessAuthForm mode="sign-in" callbackUrl={callbackUrl} />;
}

export default function SignInPage() {
  return (
    <Suspense>
      <SignInInner />
    </Suspense>
  );
}
