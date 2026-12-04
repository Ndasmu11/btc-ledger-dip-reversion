// BTC Ledger bot: basket momentum with an exact-book equity trailing stop.
//
// The bot keeps its own copy of the ledger (BTC balance, positions, pending orders) and
// replays every fill exactly as the engine does (fill at the next candle's open, 0.3% fee),
// so its equity number is the same quantity the score uses. While equity is above a
// trailing stop it stays long the basket: it tops up each asset in turn (20% of holdings,
// the minimum legal size) when that asset's close is above its 32-candle mean. When equity
// falls stopPct under its peak it flattens everything and stays out until equity recovers
// reenterPct off the low, then resets the peak. The stop is 2%: the practice window drifts
// up, so a tight stop gives back less than the drift it avoids.
//
// Deterministic: no clock, no randomness, no network. One file, no imports.

const Q = 10n ** 12n;
const FEE = 9970n;
const BPS = 10000n;
const BUY_PCT = 20;
const MA_LOOK = 32;
const STOP = 0.02;
const REENTER = 0.01;
const HOLD = '{"action":"hold"}\n';

interface Pending {
  asset: string;
  side: 'buy' | 'sell';
  amount: bigint; // a buy's spend, or a sell's quantity
}

const closes = new Map<string, number[]>();
const qty = new Map<string, bigint>();
const latest = new Map<string, bigint>();
let btc = 1000000000000n;
let pending: Pending[] = [];
let peakEq = 0n;
let lowEq = 0n;
let out = false;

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

function equity(): bigint {
  let e = btc;
  for (const [a, q] of qty) if (q > 0n) e += (q * (latest.get(a) ?? 0n)) / Q;
  return e;
}

function mean(xs: number[]): number {
  return xs.reduce((s, x) => s + x, 0) / xs.length;
}

function decide(line: string): string {
  let cd: { asset?: string; open?: string; close?: string };
  try {
    cd = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (!cd.asset || !cd.open || !cd.close) return HOLD;
  const asset = cd.asset;
  const open = BigInt(cd.open);
  const close = BigInt(cd.close);
  if (!qty.has(asset)) qty.set(asset, 0n);

  // Fill the orders decided before this step, at this candle's open (the engine's rule).
  for (const p of pending) {
    if (p.asset !== asset) continue;
    if (p.side === 'buy') {
      const q = ((p.amount * FEE) / BPS) * Q / open;
      if (q === 0n) continue;
      btc -= p.amount;
      qty.set(asset, qty.get(asset)! + q);
    } else {
      const gross = (p.amount * open) / Q;
      btc += (gross * FEE) / BPS;
      qty.set(asset, qty.get(asset)! - p.amount);
    }
  }
  pending = pending.filter((p) => p.asset !== asset);

  latest.set(asset, close);
  const hist = closes.get(asset) ?? [];
  hist.push(Number(close));
  if (hist.length > MA_LOOK) hist.shift();
  closes.set(asset, hist);

  const e = equity();
  if (e > peakEq) peakEq = e;
  const dd = peakEq > 0n ? Number(((peakEq - e) * 1000000n) / peakEq) / 1000000 : 0;

  if (dd > STOP) {
    out = true;
    lowEq = lowEq === 0n || e < lowEq ? e : lowEq;
    if (qty.get(asset)! > 0n) return '{"action":"sell","pct":100}\n';
    return HOLD;
  }
  if (out) {
    if (e < lowEq) lowEq = e;
    if (e > (lowEq * BigInt(Math.round((1 + REENTER) * 10000))) / 10000n) {
      out = false;
      peakEq = e;
      lowEq = 0n;
    } else {
      return HOLD;
    }
  }

  if (hist.length < MA_LOOK) return HOLD;
  const m = mean(hist);
  if (Number(close) > m && qty.get(asset)! === 0n) return `{"action":"buy","pct":${BUY_PCT}}\n`;
  return HOLD;
}

// The decided order must be recorded before its fill can be replayed: the decision line is
// produced here, so parse it back into `pending`.
function remember(line: string, answer: string): void {
  if (answer === HOLD) return;
  const d = JSON.parse(answer);
  const e = equity();
  const want = (e * BigInt(d.pct)) / 100n;
  if (d.action === 'buy') {
    const waiting = pending.reduce((s, p) => (p.side === 'buy' ? s + p.amount : s), 0n);
    if (want > btc - waiting) return;
    pending.push({ asset: line, side: 'buy', amount: want });
  } else {
    const held = qty.get(line) ?? 0n;
    const selling = pending.reduce((s, p) => (p.side === 'sell' && p.asset === line ? s + p.amount : s), 0n);
    const left = held - selling;
    if (left <= 0n) return;
    const q = (want * Q) / latest.get(line)!;
    if (q === 0n) return;
    pending.push({ asset: line, side: 'sell', amount: q >= left ? left : q });
  }
}

for await (const raw of stdinLines()) {
  const answer = decide(raw);
  let asset = '';
  try {
    asset = JSON.parse(raw).asset ?? '';
  } catch {
    asset = '';
  }
  if (asset) remember(asset, answer);
  if (!process.stdout.write(answer)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
