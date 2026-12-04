# Strategy

The bot tracks its own ledger exactly: BTC balance, a position per asset, and the pending
orders not yet filled. Each candle line first fills the orders decided on the previous step
at this candle's open (0.3% fee, as the rules say), then updates that asset's 32-candle close
history and computes equity (BTC plus every position at its latest close).

- **Stance.** While equity is above its trailing stop the bot wants to be long the basket.
  On an asset it does not hold, whose close is above its 32-candle mean, it buys 20% of
  holdings (the minimum legal size), so the book fills up one asset at a time.
- **Drawdown breaker.** Equity is compared with its peak. A drawdown past 2% flattens every
  position (sell 100%) and blocks new buys; the bot re-enters once equity is 1% above the
  low it made while out, then resets the peak to the new equity.
- **Determinism.** No clock, no randomness, no network: the same candles always give the
  same decisions, which the two-execution check requires.
