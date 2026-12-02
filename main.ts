// Slow-trend cbBTC bot for the make.fun bars-replay protocol.
//
// Reads hello, then one batch per minute carrying the latest bar, and
// answers each batch with orders. The strategy follows a slow trend:
// it buys cbBTC when a 50-bar exponential average of closes moves
// above a 150-bar exponential average that is itself rising, holds
// while the fast average stays on top, and sells on the cross back
// or on a 1.5 percent stop below its fill price, then waits out a
// short cooldown. All arithmetic is integer arithmetic, so two runs
// over the same bars produce the same orders.

import { createInterface } from "node:readline";

const FAST_N = 50;
const SLOW_N = 150;
const ENTRY_BUFFER_BPS = 5;
const SIZE_PCT = 95;
const MAX_SLIPPAGE_BPS = 200;
const MIN_BARS = 160;
const SLOPE_BARS = 60;
const STOP_BPS = 150;
const COOLDOWN_BARS = 20;

function emaStep(prev: number | null, value: number, n: number): number {
  if (prev === null) return value;
  return Math.floor((2 * value + (n - 1) * prev) / (n + 1));
}

let symbol = "CBBTC";
let minNotional = 1000000;
let fast: number | null = null;
let slow: number | null = null;
const slowHistory: number[] = [];
let barsSeen = 0;
let pendingSide: string | null = null;
let orderCounter = 0;
let entryPrice: number | null = null;
let cooldownLeft = 0;

const rl = createInterface({ input: process.stdin });

rl.on("line", (line: string) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  const msg = JSON.parse(trimmed);
  if (msg.type === "hello") {
    if (msg.symbols && msg.symbols.length > 0) symbol = msg.symbols[0].symbol;
    if (msg.fees && msg.fees.min_notional_quote_units) {
      minNotional = Number(msg.fees.min_notional_quote_units);
    }
    return;
  }
  if (msg.type === "done") {
    rl.close();
    return;
  }
  if (msg.type !== "batch") return;

  const seq = msg.seq;
  const account = msg.account || {};
  const cash = Number(account.cash_quote_units || "0");
  let heldQty = 0;
  for (const pos of account.positions || []) {
    if (pos.symbol === symbol) heldQty = Number(pos.qty || "0");
  }

  for (const fill of msg.fills || []) {
    if (fill.symbol === symbol) {
      pendingSide = null;
      if (fill.status === "filled" && fill.side === "buy") {
        entryPrice = Number(fill.price);
      }
      if (fill.status === "filled" && fill.side === "sell") {
        entryPrice = null;
      }
    }
  }

  let close: number | null = null;
  for (const bar of msg.bars || []) {
    if (bar.symbol === symbol) close = Number(bar.c);
  }
  if (close !== null) {
    barsSeen += 1;
    fast = emaStep(fast, close, FAST_N);
    slow = emaStep(slow, close, SLOW_N);
    slowHistory.push(slow);
    if (slowHistory.length > SLOPE_BARS + 1) slowHistory.shift();
  }

  const orders: unknown[] = [];
  if (close !== null && barsSeen >= MIN_BARS && pendingSide === null && fast !== null && slow !== null) {
    if (heldQty === 0) {
      const rising = slowHistory.length > SLOPE_BARS && slow > slowHistory[0];
      let trendUp = fast * 10000 > slow * (10000 + ENTRY_BUFFER_BPS);
      if (cooldownLeft > 0) {
        cooldownLeft -= 1;
        trendUp = false;
      }
      if (trendUp && rising) {
        const spend = Math.floor((cash * SIZE_PCT) / 100);
        if (spend >= minNotional) {
          orderCounter += 1;
          orders.push({
            side: "buy",
            client_id: "b" + orderCounter,
            symbol: symbol,
            notional_quote_units: String(spend),
            max_slippage_bps: MAX_SLIPPAGE_BPS,
          });
          pendingSide = "buy";
        }
      }
    } else {
      const stopped =
        entryPrice !== null && close * 10000 < entryPrice * (10000 - STOP_BPS);
      if (stopped) cooldownLeft = COOLDOWN_BARS;
      if (fast < slow || stopped) {
        orderCounter += 1;
        orders.push({
          side: "sell",
          client_id: "s" + orderCounter,
          symbol: symbol,
          qty: String(heldQty),
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        });
        pendingSide = "sell";
      }
    }
  }

  process.stdout.write(JSON.stringify({ type: "reply", seq: seq, orders: orders }) + "\n");
});
