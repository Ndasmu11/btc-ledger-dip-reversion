// BTC Ledger bot: buy dips in assets that are still below their long mean, exit on recovery.
// Mean-reversion entry: an asset trading under its N-candle mean with a sharp negative
// short-term z-score is a dip worth buying; it is sold once it is back over the mean, the
// z-score has flipped positive, or it has fallen trailing-pct from its peak since entry.
// One position per asset at a time (buy 20% of holdings), deterministic, no clock, no randomness.

const STEP_MS = 15 * 60_000;
const MA_LOOK = 64;
const Z_LOOK = 16;
const Z_ENTRY = 1.5;
const Z_EXIT = 1.0;
const TRAIL = 0.01;
const BUY_PCT = 20;
const SELL_PCT = 100;
const HOLD = '{"action":"hold"}\n';

interface View {
  closes: number[];
  held: boolean;
  peak: number;
}

const views = new Map<string, View>();

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

function viewOf(asset: string): View {
  let v = views.get(asset);
  if (!v) {
    v = { closes: [], held: false, peak: 0 };
    views.set(asset, v);
  }
  return v;
}

function zScore(xs: number[]): number {
  const rets: number[] = [];
  for (let i = 1; i < xs.length; i++) rets.push(xs[i] / xs[i - 1] - 1);
  const m = rets.reduce((s, r) => s + r, 0) / rets.length;
  const v = rets.reduce((s, r) => s + (r - m) * (r - m), 0) / rets.length;
  const sd = Math.sqrt(v) || 1e-9;
  return (rets[rets.length - 1] - m) / sd;
}

function decide(line: string): string {
  let cd: { asset?: string; open?: string; close?: string; t?: number };
  try {
    cd = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (!cd.asset || !cd.close) return HOLD;
  const v = viewOf(cd.asset);
  const close = Number(cd.close);
  if (!Number.isFinite(close) || close <= 0) return HOLD;
  v.closes.push(close);
  if (v.closes.length > Math.max(MA_LOOK, Z_LOOK + 1)) v.closes.shift();
  if (v.closes.length < MA_LOOK) return HOLD;

  const mean = v.closes.slice(-MA_LOOK).reduce((s, c) => s + c, 0) / MA_LOOK;
  const z = zScore(v.closes.slice(-(Z_LOOK + 1)));

  if (v.held) {
    v.peak = Math.max(v.peak, close);
    if (close > mean || z > Z_EXIT || close < v.peak * (1 - TRAIL)) {
      v.held = false;
      v.peak = 0;
      return `{"action":"sell","pct":${SELL_PCT}}\n`;
    }
    return HOLD;
  }
  if (close < mean && z < -Z_ENTRY) {
    v.held = true;
    v.peak = close;
    return `{"action":"buy","pct":${BUY_PCT}}\n`;
  }
  return HOLD;
}

for await (const line of stdinLines()) {
  const out = decide(line);
  if (!process.stdout.write(out)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
