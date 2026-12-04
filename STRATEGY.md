# Strategy

Every 15-minute candle line is fed into a per-asset history of closes (kept to 64 candles).

Entry (no position in that asset): buy 20% of total holdings when the close is below the
64-candle mean and the last 15-minute return is more than 1.5 standard deviations below the
mean of the last 16 returns (a dip in an asset that is cheap against its own recent average).

Exit (position held): sell 100% when the close is back above the 64-candle mean, the last
return's z-score is above +1.0, or the close is 1% under the highest close since entry
(trailing stop).

All state is per-asset and deterministic: no clock, no randomness, no network.
