import type { AcceptDeps, IdempotencyRecord } from "../src/accept.js";
import { RevertedError, TimeoutError, type ChainClient, type Refund, type Transfer } from "../src/deps.js";
import { Inventory, type Position } from "../src/inventory.js";
import type { QuoteDeps } from "../src/quotes.js";
import type { SettlementDeps } from "../src/settlement.js";
import { Table } from "../src/store.js";
import type { Chain, Quote, Trade } from "../src/types.js";
import { PRICE_SCALE } from "../src/units.js";

export const ONE_ETHER = 10n ** 18n;

const DECIMALS: Record<string, number> = { WETH: 18, DAI: 18, USDC: 6, WBTC: 8 };
/** Lower rank is the quote asset of a pair: WETH/USDC, WETH/DAI, WBTC/WETH, ... */
const QUOTE_RANK: Record<string, number> = { USDC: 0, DAI: 1, WETH: 2, WBTC: 3 };

export class Recorder<T> {
  readonly items: T[] = [];
  async enqueue(item: T) {
    this.items.push(item);
  }
}

/**
 * Fake chain. `script` controls upcoming send() calls (empty means "ok"):
 *   revert             rejected, never executes
 *   timeout-confirmed  executes, but the client gives up waiting
 *   timeout-pending    broadcast but still pending; lands on flushPending()
 */
export class FakeChain implements ChainClient {
  readonly confirmed = new Map<string, { txHash: string; transfer: Transfer }>();
  readonly pending = new Map<string, Transfer>();
  readonly script: ("ok" | "revert" | "timeout-confirmed" | "timeout-pending")[] = [];

  async send(transfer: Transfer): Promise<string> {
    const key = transfer.idempotencyKey;
    if (this.confirmed.has(key)) return this.confirmed.get(key)!.txHash;
    if (this.pending.has(key)) throw new TimeoutError("still pending");
    const behavior = this.script.shift() ?? "ok";
    if (behavior === "revert") throw new RevertedError("execution reverted");
    if (behavior === "timeout-pending") this.pending.set(key, transfer);
    else this.confirm(transfer);
    if (behavior !== "ok") throw new TimeoutError("no confirmation observed");
    return this.confirmed.get(key)!.txHash;
  }

  async findConfirmed(key: string) {
    return this.confirmed.get(key)?.txHash;
  }

  flushPending() {
    for (const transfer of this.pending.values()) this.confirm(transfer);
    this.pending.clear();
  }

  deliveredTo(address: string): bigint {
    return [...this.confirmed.values()].reduce((sum, { transfer }) => (transfer.to === address ? sum + transfer.amount : sum), 0n);
  }

  private confirm(transfer: Transfer) {
    this.confirmed.set(transfer.idempotencyKey, { txHash: `0x${this.confirmed.size + 1}`, transfer });
  }
}

export async function setup(opts: { feeBps?: number; spreadBps?: number } = {}) {
  const tables = {
    quotes: new Table<Quote>(),
    trades: new Table<Trade>(),
    idempotency: new Table<IdempotencyRecord>(),
    positions: new Table<Position>(),
  };
  const inventory = new Inventory(tables.positions);
  const clock = { t: 1_700_000_000_000, now() { return this.t; } };
  const mids = new Map<string, { price: bigint; updatedAt: number }>();
  const blocked = new Set<string>();
  const chain = new FakeChain();
  const settlementQueue = new Recorder<string>();
  const refundQueue = new Recorder<Refund>();

  const quoteDeps: QuoteDeps = {
    quotes: tables.quotes,
    assets: {
      get: (_chain, symbol) => ({ symbol, decimals: DECIMALS[symbol] }),
      pair: (_chain, a, b) => (QUOTE_RANK[a] < QUOTE_RANK[b] ? { base: b, quote: a } : { base: a, quote: b }),
    },
    prices: { getMid: async (_chain, base, quote) => mids.get(`${base}/${quote}`)! },
    compliance: { isBlocked: async (address) => blocked.has(address) },
    clock,
    config: { ttlMs: 15_000, feeBps: opts.feeBps ?? 10, spreadBps: opts.spreadBps ?? 0, maxPriceAgeMs: 5_000 },
  };
  const acceptDeps: AcceptDeps = { ...tables, inventory, settlementQueue, clock };
  const settlementDeps: SettlementDeps = { trades: tables.trades, inventory, chain, pricing: quoteDeps, refundQueue };

  return {
    quoteDeps, acceptDeps, settlementDeps, tables, clock, chain, blocked, settlementQueue, refundQueue,
    /** Sets a mid price in whole units, e.g. setMid("WETH", "USDC", 3000n). */
    setMid(base: string, quote: string, wholeUnits: bigint, ageMs = 0) {
      mids.set(`${base}/${quote}`, { price: wholeUnits * PRICE_SCALE, updatedAt: clock.now() - ageMs });
    },
    async fund(chainName: Chain, asset: string, amount: bigint) {
      await tables.positions.insert({ id: Inventory.key(chainName, asset), available: amount, reserved: 0n });
    },
  };
}
