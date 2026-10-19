import { randomUUID } from "node:crypto";
import type { Clock, Queue } from "./deps.js";
import { Inventory } from "./inventory.js";
import { Table } from "./store.js";
import type { AcceptRequest, Quote, Trade } from "./types.js";

export interface IdempotencyRecord {
  id: string; // the client's idempotency key
  tradeId: string;
}

export interface AcceptDeps {
  quotes: Table<Quote>;
  trades: Table<Trade>;
  idempotency: Table<IdempotencyRecord>;
  inventory: Inventory;
  settlementQueue: Queue;
  clock: Clock;
}

export class QuoteNotFoundError extends Error {}
export class QuoteNotOpenError extends Error {}
export class QuoteExpiredError extends Error {}
export class InsufficientInventoryError extends Error {}

export async function acceptQuote(deps: AcceptDeps, req: AcceptRequest): Promise<Trade> {
  // A retried request returns the trade created by the first attempt.
  const seen = await deps.idempotency.get(req.idempotencyKey);
  if (seen) {
    const trade = await deps.trades.get(seen.tradeId);
    if (!trade) throw new Error(`idempotency record points at missing trade ${seen.tradeId}`);
    return trade;
  }

  const quote = await deps.quotes.get(req.quoteId);
  if (!quote) throw new QuoteNotFoundError(req.quoteId);
  if (quote.status !== "OPEN") throw new QuoteNotOpenError(quote.id);
  if (deps.clock.now() > quote.expiresAt) throw new QuoteExpiredError(quote.id);

  const available = await deps.inventory.available(quote.chain, quote.outAsset);
  if (available < quote.outAmount) {
    throw new InsufficientInventoryError(`${quote.outAsset} on ${quote.chain}`);
  }
  await deps.inventory.reserve(quote.chain, quote.outAsset, quote.outAmount);

  const trade: Trade = {
    id: randomUUID(),
    quoteId: quote.id,
    chain: quote.chain,
    inAsset: quote.inAsset,
    inAmount: quote.inAmount,
    outAsset: quote.outAsset,
    outAmount: quote.outAmount,
    recipient: req.recipient ?? quote.recipient,
    status: "PENDING",
  };

  await deps.quotes.update(quote.id, { status: "ACCEPTED" });
  await deps.trades.insert(trade);
  await deps.idempotency.insert({ id: req.idempotencyKey, tradeId: trade.id });
  await deps.settlementQueue.enqueue(trade.id);
  return trade;
}
