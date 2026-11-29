'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Sun, Moon } from 'lucide-react';
import { IconButton } from '@astryxdesign/core';
import AstryxScope from '@/components/astryx/AstryxScope';

export default function ThemeToggle() {
  const t = useTranslations('theme');
  const [dark, setDark] = useState(true);

  useEffect(() => {
    const stored = localStorage.getItem('theme');
    const isDark = stored === 'dark' || (!stored && document.documentElement.classList.contains('dark'));
    setDark(isDark);
  }, []);

  function toggle() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle('dark', next);
    localStorage.setItem('theme', next ? 'dark' : 'light');
    // Keep <meta name="color-scheme"> in sync so native UI (scrollbars,
    // form controls) follows the pinned scheme, per the dark-mode guide.
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', next ? 'dark' : 'light');
  }

  const label = dark ? t('switchToLight') : t('switchToDark');
  return (
    <AstryxScope>
      <IconButton
        variant="ghost"
        label={label}
        tooltip={label}
        icon={dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
        onClick={toggle}
      />
    </AstryxScope>
  );
}
