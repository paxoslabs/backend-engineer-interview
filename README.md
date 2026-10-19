# RFQ Service: Code Review Exercise

**Time:** 60 minutes. **No AI tools.** You may run the code, add logging, and write tests.

## Context

This service lets users of a brokerage app swap one crypto asset for another on a single chain. The house fills every trade from its own inventory.

1. **Quote.** The user asks for a price, either for an exact amount they pay or an exact amount they receive. We price it off a mid-market price plus a spread and fee, and return a quote valid for 15 seconds (`src/quotes.ts`).
2. **Accept.** The user accepts the quote. We reserve inventory and create a trade (`src/accept.ts`).
3. **Settle.** A worker sends the output asset to the user's wallet, or refunds the user if that fails (`src/settlement.ts`).

The code is about to ship to production. The tests pass. **It contains several problems, of different kinds and severities.** You are not expected to find them all. We'd rather see you understand a few problems deeply than list many superficially.

## Your task

Review the code as if it's a PR you have to approve. For each problem you find:

1. Describe a **concrete scenario** where it causes incorrect behavior.
2. Say **how severe** it is and why.
3. Propose a **fix**.
4. Describe the **test** that would have caught it.

Think out loud. We care more about how you read and reason than about how many problems you find.

## How this runs in production

- The API runs as **several instances** behind a load balancer. Requests from the same user can reach different instances at the same time.
- **Several settlement workers** consume the queue concurrently. The queue delivers at least once.
- `src/store.ts` is an in-memory stand-in for **Postgres**. Read each method as one SQL statement. Its header comment gives the mapping.
- Amounts are integers in each asset's smallest unit. For example, 1 USDC = 1,000,000 units (6 decimals) and 1 WETH = 10^18 units (18 decimals).

## Out of scope

HTTP layer, auth, logging, configuration, code style, and performance. Focus on whether the system does the right thing with money.

## Running

```bash
npm install
npm test
```

## Layout

```
src/
  types.ts        domain types
  units.ts        fixed-point math helpers
  store.ts        database stand-in
  deps.ts         interfaces for external services (prices, compliance, chain)
  retry.ts        retry helper
  inventory.ts    house inventory: reserve / commit / release
  quotes.ts       createQuote: bid/ask around mid, exact-in and exact-out
  accept.ts       acceptQuote
  settlement.ts   settleTrade
test/
  fixtures.ts     fakes and test setup
  rfq.test.ts
```
