import { RevertedError, type ChainClient, type Queue, type Refund } from "./deps.js";
import { Inventory } from "./inventory.js";
import { quoteExactIn, type QuoteDeps } from "./quotes.js";
import { Table } from "./store.js";
import type { Trade } from "./types.js";

const MAX_SEND_ATTEMPTS = 3;

export interface SettlementDeps {
  trades: Table<Trade>;
  inventory: Inventory;
  chain: ChainClient;
  pricing: QuoteDeps;
  /** Returns funds to the user for trades that did not settle. */
  refundQueue: Queue<Refund>;
}

/**
 * Delivers the output asset for one accepted trade.
 *
 * Several workers consume the settlement queue concurrently, and the queue
 * delivers at least once, so the same trade id can arrive more than once.
 */
export async function settleTrade(deps: SettlementDeps, tradeId: string): Promise<void> {
  // Claim the trade so only one worker ever sends it.
  const claimed = await deps.trades.updateIf(
    tradeId,
    (t) => t.status === "PENDING",
    { status: "SENDING" },
  );
  if (!claimed) return;

  const trade = await deps.trades.get(tradeId);
  if (!trade) throw new Error(`claimed trade ${tradeId} disappeared`);

  // Deliver at the live rate, so the user never receives a stale price.
  const amount = await quoteExactIn(deps.pricing, trade, trade.inAmount);

  let txHash: string | undefined;
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_SEND_ATTEMPTS && !txHash; attempt++) {
    try {
      txHash = await deps.chain.send({
        chain: trade.chain,
        asset: trade.outAsset,
        to: trade.recipient,
        amount,
        idempotencyKey: `${trade.id}:${attempt}`,
      });
    } catch (err) {
      lastError = err;
      if (err instanceof RevertedError) break; // a revert will not succeed on retry
    }
  }

  if (txHash) {
    await deps.trades.update(trade.id, { status: "SETTLED", txHash });
    await deps.inventory.commit(trade.chain, trade.outAsset, trade.outAmount);
  } else {
    await deps.trades.update(trade.id, { status: "FAILED", failureReason: String(lastError) });
    await deps.inventory.release(trade.chain, trade.outAsset, trade.outAmount);
    await deps.refundQueue.enqueue({
      tradeId: trade.id,
      to: trade.recipient,
      asset: trade.inAsset,
      amount: trade.outAmount,
    });
  }
}
