import type { Chain } from "./types.js";

export interface AssetMeta {
  symbol: string;
  decimals: number;
}

export interface AssetRegistry {
  /** Throws if the asset is not supported on the chain. */
  get(chain: Chain, symbol: string): AssetMeta;
  /** The canonical market for two assets, in either order. e.g. (USDC, WETH) -> { base: "WETH", quote: "USDC" }. */
  pair(chain: Chain, a: string, b: string): { base: string; quote: string };
}

export interface PriceFeed {
  /** Mid price in whole units of `quote` per whole unit of `base`, scaled by PRICE_SCALE, and when it was observed (epoch ms). */
  getMid(chain: Chain, base: string, quote: string): Promise<{ price: bigint; updatedAt: number }>;
}

export interface ComplianceScreen {
  /** True if the address is sanctioned or otherwise blocked. */
  isBlocked(address: string): Promise<boolean>;
}

export interface Transfer {
  chain: Chain;
  asset: string;
  to: string;
  amount: bigint;
  /** The chain client will never execute two transfers with the same key. */
  idempotencyKey: string;
}

export class RevertedError extends Error {}
export class TimeoutError extends Error {}

export interface ChainClient {
  /**
   * Broadcasts a transfer from the house wallet and waits for confirmation.
   * Resolves with the transaction hash once confirmed.
   *
   * Throws RevertedError if the transfer was rejected. It definitely did not
   * execute.
   *
   * Throws TimeoutError if confirmation was not observed within the client's
   * deadline. The transfer may or may not have been broadcast, and may still
   * confirm later.
   */
  send(transfer: Transfer): Promise<string>;

  /** Looks up a transfer by idempotency key. Returns its tx hash if it confirmed. */
  findConfirmed(idempotencyKey: string): Promise<string | undefined>;
}

export interface Clock {
  now(): number;
}

export interface Queue<T = string> {
  enqueue(item: T): Promise<void>;
}

export interface Refund {
  tradeId: string;
  to: string;
  asset: string;
  amount: bigint;
}
