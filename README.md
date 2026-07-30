# 👁️ HL Wallet Tracker

A mobile-first, single-page app that tracks any **Hyperliquid** wallet on-chain and fires a **browser notification** when the wallet has new activity. Inspired by Hyperdash address pages, kept deliberately to a thin MVP: **address in → track on-chain → notify on new fills.**

## The core loop

1. Paste a Hyperliquid wallet address (`0x…`).
2. The app polls Hyperliquid's public info API on an interval you choose (15s / 30s / 1m).
3. It shows the wallet's live portfolio, open positions, and recent fills.
4. When a **new fill** appears, you get a Web Notification (if you granted permission).

## What it surfaces

Everything comes from what the free API actually returns:

- **Account value**, open-position **notional**, total **unrealized PnL**, and **withdrawable** balance (`clearinghouseState`).
- **Open positions** — coin, long/short, size, entry price, position value, per-position unrealized PnL.
- **Recent fills** — direction, size, price, time, and realized (closed) PnL when present (`userFills`).

No analytics dashboards, no historical charts — just the loop.

## Notifications

Uses the browser **Web Notifications API** — polling + notify on new activity. New fills are detected by tracking the highest trade id (`tid`) seen; anything newer on the next poll triggers a notification. No email/SMS/push infrastructure.

- Tap **Enable notifications** and grant permission.
- Notifications only fire for activity that arrives *after* you start tracking (the first load establishes a baseline, so you don't get spammed with history).
- Polling pauses when the tab is hidden and resumes (with an immediate refresh) when you return.

> Note: browser notifications require the tab/PWA to be open in the background. True push-when-closed would need a service worker + push server, which is intentionally out of scope for this MVP.

## Data source & security

- **Source:** Hyperliquid public info API — `POST https://api.hyperliquid.xyz/info`. It is CORS-open and needs **no API key**.
- **No backend, no exposed endpoints.** The app is 100% static and read-only; it never holds keys, seeds, or custody. There is nothing to authenticate because the app serves no API of its own.
- **No secrets in the repo.** See `.env.example` — the MVP requires zero env vars; the file documents where secrets would go if a backend is added later. `.env` is gitignored.
- Wallet address and preferences are stored only in your browser's `localStorage`.

## Run it

It's plain static HTML/CSS/JS — no build step. Serve the folder over http (needed for the Notifications API):

```bash
# any static server works, e.g.
python3 -m http.server 8080
# then open http://localhost:8080 on your phone or desktop
```

Or deploy the folder to any static host (GitHub Pages, Netlify, Vercel, Cloudflare Pages).

## Mobile-first

Designed for a phone viewport first: single-column layout, 16px inputs (no iOS zoom), safe-area insets, sticky header, large tap targets. It scales up gracefully on wider screens (metrics go to a 4-up row).

## Theme

Light / dark / system toggle in the header, persisted in `localStorage`.

## Tech

Vanilla HTML + CSS + ES modules. Zero dependencies, zero build.

---

*Read-only tool. Not financial advice.*
