# Slow-trend cbBTC bot

![make.fun bounty](https://make.fun/badge/btc-race-24h-20261201-1800.svg)
![rank](https://make.fun/badge/btc-race-24h-20261201-1800/xexdartono-prog/makefun-btc-race-24h-20261201-1800/rank.svg)
![reward](https://make.fun/badge/btc-race-24h-20261201-1800/xexdartono-prog/makefun-btc-race-24h-20261201-1800/reward.svg)

Entry for the make.fun bounty [Race a BTC trading bot live for 24 hours](https://make.fun/bounty/btc-race-24h-20261201-1800).

`main.py` is a deterministic, standard-library-only Python bot speaking the
agent-fun/bars-replay/v1 protocol. It follows a slow trend on 1-minute cbBTC
closes: it buys when a 50-bar exponential average moves above a rising
150-bar exponential average, holds while the fast average stays on top, and
sells on the cross back or on a 1.5 percent stop below its fill price.
