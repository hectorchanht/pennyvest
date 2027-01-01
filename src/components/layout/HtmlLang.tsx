'use client';

import { useEffect } from 'react';

/** <html> sits above the [locale] segment, so a language switch without a reload has to set its lang here.
 *  Screen readers and Dawn Lang (the choice carried to other Dawn apps) both read it. */
export default function HtmlLang({ locale }: { locale: string }) {
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  return null;
}
