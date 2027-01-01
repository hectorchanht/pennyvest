import { Inter, Noto_Sans_TC } from 'next/font/google';
import '@/app/globals.css';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

const notoSansTC = Noto_Sans_TC({
  subsets: ['latin'],
  variable: '--font-noto-sans-tc',
  display: 'swap',
  weight: ['400', '500', '700'],
});

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html suppressHydrationWarning className={`${inter.variable} ${notoSansTC.variable}`}>
      <head>
        <meta name="color-scheme" content="light dark" />
        <link rel="manifest" href="/site.webmanifest" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        {/* eslint-disable-next-line @next/next/no-sync-scripts -- it has to run before the app reads its language */}
        <script src="https://dawnstudio.app/lib/dawn-lang/v1/dawn-lang.js" data-langs="en,zh-HK" />
        <script dangerouslySetInnerHTML={{ __html: `(function(){var t=localStorage.getItem('theme');var d=t==='dark'||(!t&&window.matchMedia('(prefers-color-scheme:dark)').matches);if(d)document.documentElement.classList.add('dark');var cs=document.querySelector('meta[name="color-scheme"]');if(cs&&(t==='dark'||t==='light'))cs.content=t;var m=location.pathname.match(/^\\/(zh-HK|zh)/);document.documentElement.lang=m?'zh-HK':'en';})();` }} />
        {/* Cloudflare Web Analytics */}<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "9e939fe6c32b450d9edcfbe41256e8ee"}'></script>
      </head>
      <body>{children}</body>
    </html>
  );
}
