# Evolutionary AI Trading Dashboard — Cloudflare-native

This project uses Cloudflare Workers (JavaScript), Workers Static Assets, Workers KV, and Cron Triggers. It does not use Streamlit or a separate Python server.

## Included files

- `src/index.js` — API, market data, indicators, strategy, risk sizing, scheduled Telegram alerts.
- `public/index.html` — responsive dark dashboard and Plotly chart UI.
- `wrangler.jsonc` — Worker, assets, KV and 15-minute Cron configuration.
- `package.json` — Wrangler CLI dependency and commands.

## Requirements

- Cloudflare account
- Node.js 20+ and npm
- Git (optional)
- Twelve Data API key is optional; Yahoo Finance is the fallback.
- Telegram bot token and chat ID for scheduled alerts.

## Deploy from Windows PowerShell

1. Install Node.js LTS from https://nodejs.org/ and restart PowerShell.
2. Extract the project folder. In PowerShell, `cd` into `evolutionary-cloudflare`.
3. Install dependencies:
   `npm install`
4. Create a KV namespace:
   `npx wrangler kv namespace create ALERT_STATE`
5. Copy the returned namespace ID into `wrangler.jsonc`, replacing `REPLACE_WITH_YOUR_KV_NAMESPACE_ID`.
6. Log in:
   `npx wrangler login`
7. Add Telegram secrets:
   `npx wrangler secret put TELEGRAM_BOT_TOKEN`
   `npx wrangler secret put TELEGRAM_CHAT_ID`
8. Optional Twelve Data key:
   `npx wrangler secret put TWELVE_DATA_API_KEY`
9. Optional scheduled-scan defaults:
   `npx wrangler secret put DEFAULT_BALANCE`
   `npx wrangler secret put DEFAULT_RISK_PCT`
   `npx wrangler secret put GOLD_SPOT_OFFSET`
   These are used by scheduled Telegram scans; defaults are 3000, 1, and 0.
10. Test locally:
    `npm run dev`
    Open the local URL printed by Wrangler. The first market request can take several seconds.
11. Deploy:
    `npm run deploy`
12. Open the `*.workers.dev` URL printed by Wrangler.

## Telegram setup

1. In Telegram, open `@BotFather`, send `/newbot`, and follow its prompts.
2. Save the bot token privately.
3. Open your new bot and press Start (or send `/start`).
4. Get your chat ID using a trusted Telegram bot such as `@userinfobot`, or call `getUpdates` after messaging your bot.
5. Add token and chat ID using `wrangler secret put` commands above.
6. The Worker checks every 15 minutes. It sends an alert when it sees a BUY/SELL setup on a new hourly candle and records the signature in KV to avoid duplicates.

## Important behavior and limitations

- Yahoo Finance `EURUSD=X` and `GC=F` are fallback sources, not guaranteed real-time broker feeds. Yahoo may throttle or change its unauthenticated chart endpoint.
- Twelve Data is preferred when `TWELVE_DATA_API_KEY` is configured. Its API plan may limit symbols, history, or request frequency.
- The dashboard accepts an optional Twelve Data key per scan over HTTPS; it is not stored by the Worker. For scheduled Telegram scans, configure `TWELVE_DATA_API_KEY` as a Worker secret.
- Cron alerts use `DEFAULT_BALANCE`, `DEFAULT_RISK_PCT`, and `GOLD_SPOT_OFFSET` Worker secrets, not the interactive browser's local inputs. The web dashboard's scan settings are per request.
- Gold offset is applied to displayed price and price levels; ATR is the underlying futures/spot candle price movement.
- 4H candles are resampled from hourly data. The latest candle may be incomplete.
- Position sizing assumes a USD-denominated account, EURUSD 100,000 base units per lot, and gold 100 oz per lot. It excludes spread, commissions, swaps, slippage, margin and broker-specific contract settings.
- Minimum 0.01 lots can exceed target risk; the UI warns when the calculated size is smaller.
- This is a signal dashboard, not an execution bot. No orders are placed.
- The public scan endpoint has no user authentication or per-user rate limiting. For a private production deployment, add Cloudflare Access or an authenticated API and rate limiting before sharing the URL widely.
- Cron triggers are available subject to Cloudflare account limits and plan terms. Check current pricing and limits before relying on scheduled alerts.
- Never commit API keys or Telegram tokens to Git.

## Useful commands

- `npm run dev` — local development
- `npm run deploy` — deploy
- `npx wrangler tail` — view live Worker logs
- `npx wrangler secret list` — list secret names (not values)
