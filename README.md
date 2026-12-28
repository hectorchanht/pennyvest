<p align="center">
  <img src="public/logo.svg" width="80" alt="Pennyvest logo" />
</p>

<h1 align="center">Pennyvest</h1>

**[繁體中文](README.md) | [English](README.en.md)**

<p align="center">
  <strong>由一個仙開始，滾出一個雪球。</strong><br/>
  AI 驅動的策略，涵蓋每個風險級別。
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-16-black?logo=next.js" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/TypeScript-strict-blue?logo=typescript" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Tailwind-v4-38bdf8?logo=tailwindcss" alt="Tailwind v4" />
  <img src="https://img.shields.io/badge/i18n-EN%20%7C%20%E4%B8%AD%E6%96%87-green" alt="雙語" />
</p>

---

Pennyvest 是雙語投資教育平台，按不同風險級別提供資產配置建議。瀏覽四個主題策略，閱讀附影響評分的 AI 分析新聞，了解全球事件如何影響你的投資組合，全部以英文及繁體中文提供（更多語言陸續推出）。

## 策略

| 基金 | 風險 | 重點 |
|------|------|-------|
| **Future Tech（未來科技）** | 高 | AI 晶片、電動車、機械人、顛覆性 ETF |
| **Traditional Industries（傳統行業）** | 低 | 藍籌股息：食品、金融、REIT |
| **Commodities（商品）** | 中 | 黃金、石油、農產品：對沖通脹 |
| **Crypto（加密貨幣）** | 高 | BTC、ETH、SOL：數碼資產配置 |

每個基金頁面均包括一個 $1M 模擬投資組合及每日損益、附影響分析的新聞排名、AI 識別的投資機會，以及投資組合變動筆記。

## 功能

- **三種投資者類型**：保守、平衡、進取，附互動式配置圓環圖
- **基金詳情頁面**：持倉表、每日表現、市值
- **新聞影響分析**：分類標籤、影響評分（X/10）、短期及中期展望
- **投資機會**：信心評分、催化因素、風險因素、行動建議
- **投資組合筆記**：逐項持倉的調整理由、風險管理、現金策略
- **自選 AI 模型**：在每個 AI 答案旁：自動（先試免費 OpenRouter 模型，再用 Cloudflare Workers AI）、指定一個免費模型（OpenRouter 或 Cloudflare Workers AI），或你自己的 OpenRouter 模型及 key。免費模型列表即時取自各供應商，repo 內不存名單；列表或答案失敗時，直接顯示供應商原文 error。key 留在你的瀏覽器，只隨你的請求送出
- **雙語**：以 next-intl 完整支援 EN / zh-HK，路由按 locale 區分（`/en`、`/zh`）
- **深色優先設計**：深色背景配綠／藍綠品牌色

## 技術棧

- **Framework：** Next.js 16（App Router、Turbopack）
- **語言：** TypeScript（strict mode）
- **樣式：** Tailwind CSS v4 + shadcn/ui（Base style）
- **i18n：** next-intl 4.x，採用 `[locale]` 路由
- **字體：** Inter + Noto Sans TC

## 開始使用

```bash
pnpm install
pnpm dev
```

開啟 [http://localhost:3000](http://localhost:3000)，預設會重新導向至 `/en`。

### 環境變數

複製範例檔案並填入你的 key（Phase 3 即時資料所需）：

```bash
cp .env.local.example .env.local
```

## 項目結構

```
src/
├── app/
│   ├── layout.tsx              # Root layout (dark mode, fonts)
│   └── [locale]/
│       ├── layout.tsx          # Locale layout (Header, Footer, MobileTabBar)
│       ├── page.tsx            # Landing page (hero, donut, strategy cards, news)
│       ├── fund/[slug]/page.tsx # Fund detail page (report-style)
│       └── profiles/page.tsx   # Investor profiles comparison
├── components/
│   ├── landing/                # Hero, ProfileSelector, AllocationDonut, NewsCard, etc.
│   ├── strategy/               # FundHeader, EnhancedHoldingsTable, OpportunityCard, etc.
│   ├── layout/                 # Header, Footer, MobileTabBar, LanguageSwitcher
│   └── ui/                     # shadcn/ui primitives
├── lib/
│   ├── strategies/             # Fund configs, types, profiles (TypeScript, no DB)
│   ├── mock-data.ts            # Static mock data for all funds
│   └── data/                   # Server-only data boundary (Phase 3)
├── i18n/                       # Routing, request config, navigation helpers
└── messages/                   # en.json, zh-HK.json
```

## 路線圖

- [x] **Phase 1：** 基礎：Next.js scaffold、雙語路由、策略設定
- [x] **Phase 2：** 靜態頁面：landing page、基金頁面、投資者類型頁面
- [x] **Phase 2.1：** 對齊原型：圓環圖、發光按鈕、報告式基金頁面
- [ ] **Phase 3：** 即時資料：報價 feed、cache、圖表、新聞 API、AI 分析
- [ ] **Phase 4：** 合規與打磨：免責聲明、效能審查、可推出的質素

## 授權

私有，保留一切權利。

## 授權條款

本軟件以 PolyForm Noncommercial License 1.0.0 授權，見 [LICENSE](LICENSE)。

將本軟件用於商業或業務用途，須事先取得 Dawn Studio 的書面確認。
