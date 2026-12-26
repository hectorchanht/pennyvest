'use client';

import { useLocale } from 'next-intl';
import { useRouter, usePathname } from '@/i18n/navigation';
import { Globe } from 'lucide-react';
import { DropdownMenu } from '@astryxdesign/core';
import AstryxScope from '@/components/astryx/AstryxScope';

export default function LanguageSwitcher() {
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();

  function switchLocale(newLocale: string) {
    router.replace(pathname, { locale: newLocale });
  }

  return (
    <AstryxScope>
      <DropdownMenu
        button={{
          label: 'Switch language',
          tooltip: 'Switch language',
          isIconOnly: true,
          variant: 'ghost',
          icon: <Globe className="size-4" />,
          // A long press or right-click opens the very menu a tap on this button opens (conv-677).
          ...{ 'data-visible-twin': 'button[aria-haspopup="menu"]' },
        }}
        items={[
          {
            id: 'en',
            label: locale === 'en' ? <strong>English</strong> : 'English',
            onClick: () => switchLocale('en'),
          },
          {
            id: 'zh-HK',
            label: locale === 'zh-HK' ? <strong>中文 (繁體)</strong> : '中文 (繁體)',
            onClick: () => switchLocale('zh-HK'),
          },
        ]}
      />
    </AstryxScope>
  );
}
