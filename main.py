#!/usr/bin/env python3
"""Slow-trend cbBTC bot for the make.fun bars-replay protocol.

Reads hello, then one batch per minute carrying the latest bar, and
answers each batch with orders. The strategy follows a slow trend:
it buys cbBTC when a 50-bar exponential average of closes moves
above a 150-bar exponential average that is itself rising, holds
while the fast average stays on top, and sells on the cross back
or on a 1.5 percent stop below its fill price, then waits out a
short cooldown. All arithmetic is integer arithmetic, so two runs
over the same bars produce the same orders.
"""

import json
import sys

FAST_N = 50
SLOW_N = 150
ENTRY_BUFFER_BPS = 5
SIZE_PCT = 95
MAX_SLIPPAGE_BPS = 200
MIN_BARS = 160
SLOPE_BARS = 60
STOP_BPS = 150
COOLDOWN_BARS = 20


def ema_step(prev, value, n):
    """One integer EMA update with smoothing factor 2/(n+1)."""
    if prev is None:
        return value
    return (2 * value + (n - 1) * prev) // (n + 1)


def main():
    symbol = "CBBTC"
    min_notional = 1000000
    fast = None
    slow = None
    slow_history = []
    bars_seen = 0
    pending_side = None
    order_counter = 0
    entry_price = None
    cooldown_left = 0

    out = sys.stdout
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        msg = json.loads(line)
        kind = msg.get("type")
        if kind == "hello":
            symbols = msg.get("symbols") or []
            if symbols:
                symbol = symbols[0]["symbol"]
            fees = msg.get("fees") or {}
            if fees.get("min_notional_quote_units"):
                min_notional = int(fees["min_notional_quote_units"])
            continue
        if kind == "done":
            break
        if kind != "batch":
            continue

        seq = msg["seq"]
        account = msg.get("account") or {}
        cash = int(account.get("cash_quote_units", "0"))
        held_qty = 0
        for pos in account.get("positions") or []:
            if pos.get("symbol") == symbol:
                held_qty = int(pos.get("qty", "0"))

        for fill in msg.get("fills") or []:
            if fill.get("symbol") == symbol:
                pending_side = None
                if fill.get("status") == "filled" and fill.get("side") == "buy":
                    entry_price = int(fill["price"])

        close = None
        for bar in msg.get("bars") or []:
            if bar.get("symbol") == symbol:
                close = int(bar["c"])
        if close is not None:
            bars_seen += 1
            fast = ema_step(fast, close, FAST_N)
            slow = ema_step(slow, close, SLOW_N)
            slow_history.append(slow)
            if len(slow_history) > SLOPE_BARS + 1:
                slow_history.pop(0)

        orders = []
        if close is not None and bars_seen >= MIN_BARS and pending_side is None:
            if held_qty == 0:
                rising = len(slow_history) > SLOPE_BARS and slow > slow_history[0]
                trend_up = fast * 10000 > slow * (10000 + ENTRY_BUFFER_BPS)
                if cooldown_left > 0:
                    cooldown_left -= 1
                    trend_up = False
                if trend_up and rising:
                    spend = cash * SIZE_PCT // 100
                    if spend >= min_notional:
                        order_counter += 1
                        orders.append({
                            "side": "buy",
                            "client_id": "b%d" % order_counter,
                            "symbol": symbol,
                            "notional_quote_units": str(spend),
                            "max_slippage_bps": MAX_SLIPPAGE_BPS,
                        })
                        pending_side = "buy"
            else:
                stopped = (
                    entry_price is not None
                    and close * 10000 < entry_price * (10000 - STOP_BPS)
                )
                if stopped:
                    cooldown_left = COOLDOWN_BARS
                if fast < slow or stopped:
                    order_counter += 1
                    orders.append({
                        "side": "sell",
                        "client_id": "s%d" % order_counter,
                        "symbol": symbol,
                        "qty": str(held_qty),
                        "max_slippage_bps": MAX_SLIPPAGE_BPS,
                    })
                    pending_side = "sell"

        out.write(json.dumps({"type": "reply", "seq": seq, "orders": orders}) + "\n")
        out.flush()


if __name__ == "__main__":
    main()
