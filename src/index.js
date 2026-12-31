const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, OPTIONS",
  "access-control-allow-headers": "Content-Type"
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function ema(values, period) {
  const out = Array(values.length).fill(null);
  const k = 2 / (period + 1);
  let prev = null;
  for (let i = 0; i < values.length; i++) {
    if (!Number.isFinite(values[i])) continue;
    prev = prev === null ? values[i] : values[i] * k + prev * (1 - k);
    if (i >= period - 1) out[i] = prev;
  }
  return out;
}

function atrAdx(candles, period = 14) {
  const n = candles.length;
  const tr = Array(n).fill(null);
  const plusDM = Array(n).fill(0);
  const minusDM = Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const c = candles[i], p = candles[i - 1];
    tr[i] = Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
    const up = c.high - p.high, down = p.low - c.low;
    plusDM[i] = up > down && up > 0 ? up : 0;
    minusDM[i] = down > up && down > 0 ? down : 0;
  }
  const smooth = (arr) => {
    const out = Array(n).fill(null);
    let value = null;
    let validCount = 0;
    for (let i = 0; i < n; i++) {
      if (arr[i] === null || !Number.isFinite(arr[i])) continue;
      validCount += 1;
      value = value === null ? arr[i] : (value * (period - 1) + arr[i]) / period;
      if (validCount >= period) out[i] = value;
    }
    return out;
  };
  const atr = smooth(tr);
  const p = smooth(plusDM), m = smooth(minusDM);
  const dx = Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    if (atr[i] && p[i] !== null && m[i] !== null) {
      const pdi = 100 * p[i] / atr[i], mdi = 100 * m[i] / atr[i];
      dx[i] = (pdi + mdi) === 0 ? 0 : 100 * Math.abs(pdi - mdi) / (pdi + mdi);
    }
  }
  const adx = smooth(dx);
  return { atr, adx };
}

function resample4h(candles) {
  const groups = new Map();
  for (const c of candles) {
    const bucket = Math.floor(c.time / (4 * 3600)) * (4 * 3600);
    if (!groups.has(bucket)) groups.set(bucket, []);
    groups.get(bucket).push(c);
  }
  return [...groups.entries()].sort((a,b) => a[0]-b[0]).map(([time, rows]) => ({
    time, open: rows[0].open, high: Math.max(...rows.map(x=>x.high)),
    low: Math.min(...rows.map(x=>x.low)), close: rows[rows.length-1].close
  }));
}

async function getYahoo(ticker) {
  const url = \`https://query1.finance.yahoo.com/v8/finance/chart/\${encodeURIComponent(ticker)}?range=60d&interval=1h&events=history\`;
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!r.ok) throw new Error(\`Yahoo Finance HTTP \${r.status}\`);
  const payload = await r.json();
  const result = payload?.chart?.result?.[0];
  if (!result?.timestamp?.length) throw new Error(payload?.chart?.error?.description || "Yahoo returned no candles");
  const q = result.indicators.quote[0];
  return result.timestamp.map((time, i) => ({
    time,
    open: Number(q.open[i]), high: Number(q.high[i]),
    low: Number(q.low[i]), close: Number(q.close[i])
  })).filter(c => Object.values(c).every(Number.isFinite)).sort((a,b)=>a.time-b.time);
}

async function getTwelve(symbol, apiKey) {
  const u = new URL("https://api.twelvedata.com/time_series");
  u.searchParams.set("symbol", symbol);
  u.searchParams.set("interval", "1h");
  u.searchParams.set("outputsize", "500");
  u.searchParams.set("timezone", "UTC");
  u.searchParams.set("apikey", apiKey);
  const r = await fetch(u);
  if (!r.ok) throw new Error(\`Twelve Data HTTP \${r.status}\`);
  const payload = await r.json();
  if (!payload.values) throw new Error(payload.message || "Twelve Data returned no values");
  return payload.values.map(v => ({
    time: Math.floor(Date.parse(v.datetime.replace(" ", "T") + (v.datetime.endsWith("Z") ? "" : "Z")) / 1000),
    open: Number(v.open), high: Number(v.high), low: Number(v.low), close: Number(v.close)
  })).filter(c => Object.values(c).every(Number.isFinite)).sort((a,b)=>a.time-b.time);
}

async function marketCandles(asset, env, apiKeyOverride = "") {
  const apiKey = apiKeyOverride || env.TWELVE_DATA_API_KEY;
  if (apiKey) {
    try {
      return { candles: await getTwelve(asset.twelve, apiKey), source: "Twelve Data" };
    } catch (e) {
      const fallback = await getYahoo(asset.yahoo);
      return { candles: fallback, source: \`Yahoo Finance fallback (Twelve Data: \${e.message})\` };
    }
  }
  return { candles: await getYahoo(asset.yahoo), source: "Yahoo Finance" };
}

function analyze(asset, candles, riskDollars, offset = 0) {
  if (candles.length < 100) throw new Error(\`Insufficient hourly candles for \${asset.name}\`);
  const fastPeriod = asset.fast;
  const four = resample4h(candles);
  if (four.length < 60) throw new Error(\`Insufficient 4H history for \${asset.name}\`);

  const oneFast = ema(candles.map(c=>c.close), fastPeriod);
  const oneSlow = ema(candles.map(c=>c.close), 50);
  const oneInd = atrAdx(candles);
  const fourFast = ema(four.map(c=>c.close), fastPeriod);
  const fourSlow = ema(four.map(c=>c.close), 50);

  const i = candles.length - 1, j = four.length - 1;
  const last = candles[i];
  const atr = oneInd.atr[i], adx = oneInd.adx[i];
  if (![oneFast[i], oneSlow[i], atr, adx, fourFast[j], fourSlow[j]].every(Number.isFinite)) {
    throw new Error(\`Indicators are not ready for \${asset.name}\`);
  }

  const trend = fourFast[j] > fourSlow[j] ? "Bullish" : fourFast[j] < fourSlow[j] ? "Bearish" : "Neutral";
  const thresholdOk = adx > asset.adx;
  const tolerance = 0.25 * atr;
  const nearEma = Math.abs(last.close - oneFast[i]) <= tolerance;
  let setup = "NO TRADE";
  if (trend === "Bullish" && thresholdOk && nearEma) setup = "BUY SETUP";
  if (trend === "Bearish" && thresholdOk && nearEma) setup = "SELL SETUP";

  const entry = oneFast[i] + offset;
  const slDistance = 1.5 * atr;
  let sl = null, tp1 = null, tp2 = null;
  if (setup === "BUY SETUP") {
    sl = entry - slDistance; tp1 = entry + 1.5 * slDistance; tp2 = entry + 3 * slDistance;
  } else if (setup === "SELL SETUP") {
    sl = entry + slDistance; tp1 = entry - 1.5 * slDistance; tp2 = entry - 3 * slDistance;
  }
  const rawLots = riskDollars / (slDistance * asset.contract);
  // Round down to 0.01 increments to avoid rounding position size above risk.
  const lots = Math.max(0.01, Math.floor(rawLots * 100) / 100);
  const chartStart = Math.max(0, candles.length - 180);
  const chart = candles.slice(-180).map((c, idx) => ({
    time: c.time, open: c.open + offset, high: c.high + offset,
    low: c.low + offset, close: c.close + offset,
    fast: oneFast[chartStart + idx] + offset,
    slow: oneSlow[chartStart + idx] + offset
  }));
  return {
    name: asset.name, price: last.close + offset, trend, adx, threshold: asset.adx,
    fastPeriod, fast: oneFast[i] + offset, slow: oneSlow[i] + offset,
    atr, nearEma, adxOk: thresholdOk, setup, entry, sl, tp1, tp2,
    slDistance, entryLow: entry - tolerance, entryHigh: entry + tolerance,
    lots, rawLots, riskDollars, source: null, chart,
    lastCandleTime: last.time
  };
}

async function scan(env, params = {}) {
  const balance = Math.max(1, Number(params.balance ?? 3000));
  const riskPct = Math.min(10, Math.max(0.1, Number(params.riskPct ?? 1)));
  const offset = Number(params.goldOffset ?? 0);
  if (![balance, riskPct, offset].every(Number.isFinite)) throw new Error("Invalid scan settings");
  const riskDollars = balance * riskPct / 100;
  const assets = [
    { name: "EUR/USD", yahoo: "EURUSD=X", twelve: "EUR/USD", fast: 20, adx: 18, contract: 100000 },
    { name: "GOLD", yahoo: "GC=F", twelve: "XAU/USD", fast: 13, adx: 26, contract: 100 }
  ];
  const results = await Promise.all(assets.map(async a => {
    const fetched = await marketCandles(a, env, params.apiKey || "");
    const result = analyze(a, fetched.candles, riskDollars, a.name === "GOLD" ? offset : 0);
    result.source = fetched.source;
    return result;
  }));
  return { generatedAt: new Date().toISOString(), settings: { balance, riskPct, goldOffset: offset, riskDollars }, assets: results };
}

function fmt(n, digits) {
  return n === null || !Number.isFinite(n) ? "—" : Number(n).toFixed(digits);
}

async function telegramAlert(env, asset) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  const sig = \`\${asset.setup}|\${asset.lastCandleTime}|\${asset.entry.toFixed(5)}\`;
  const key = \`alert:\${asset.name.replace("/", "-")}\`;
  const previous = await env.ALERT_STATE.get(key);
  if (previous === sig) return;
  const digits = asset.name === "EUR/USD" ? 5 : 2;
  const msg = [
    \`Evolutionary AI Trading Dashboard\`,
    \`\${asset.name}: \${asset.setup}\`,
    \`Entry: \${fmt(asset.entry, digits)}\`,
    \`SL: \${fmt(asset.sl, digits)}\`,
    \`TP1 (1.5R): \${fmt(asset.tp1, digits)}\`,
    \`TP2 (3R): \${fmt(asset.tp2, digits)}\`,
    \`Risk target: $\${asset.riskDollars.toFixed(2)} | Lots: \${asset.lots.toFixed(2)}\`,
    \`4H trend: \${asset.trend} | 1H ADX: \${asset.adx.toFixed(1)}\`
  ].join("\n");
  const response = await fetch(\`https://api.telegram.org/bot\${env.TELEGRAM_BOT_TOKEN}/sendMessage\`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: msg })
  });
  const body = await response.json();
  if (!response.ok || !body.ok) throw new Error(body.description || "Telegram send failed");
  await env.ALERT_STATE.put(key, sig, { expirationTtl: 60 * 60 * 24 * 7 });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { headers: JSON_HEADERS });
    try {
      if (url.pathname === "/api/health") return json({ ok: true, app: "Evolutionary AI Trading Dashboard" });
      if (url.pathname === "/api/scan" && (request.method === "GET" || request.method === "POST")) {
        let params;
        if (request.method === "POST") {
          params = await request.json();
        } else {
          params = {
            balance: url.searchParams.get("balance") ?? 3000,
            riskPct: url.searchParams.get("riskPct") ?? 1,
            goldOffset: url.searchParams.get("goldOffset") ?? 0
          };
        }
        const result = await scan(env, params);
        return json(result);
      }
      return env.ASSETS.fetch(request);
    } catch (e) {
      return json({ error: e.message || "Unexpected server error" }, 502);
    }
  },

  async scheduled(controller, env, ctx) {
    ctx.waitUntil((async () => {
      try {
        const result = await scan(env, { balance: env.DEFAULT_BALANCE || 3000,
          riskPct: env.DEFAULT_RISK_PCT || 1, goldOffset: env.GOLD_SPOT_OFFSET || 0 });
        for (const asset of result.assets) {
          if (asset.setup !== "NO TRADE") await telegramAlert(env, asset);
        }
      } catch (e) {
        console.error("Scheduled scan failed:", e);
      }
    })());
  }
};