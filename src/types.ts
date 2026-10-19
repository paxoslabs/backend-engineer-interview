export type Chain = "ethereum" | "base" | "arbitrum";

export type QuoteStatus = "OPEN" | "ACCEPTED";

export interface Quote {
  id: string;
  chain: Chain;
  inAsset: string;
  outAsset: string;
  /** Amount the user pays, in base units of inAsset. */
  inAmount: bigint;
  /** Amount the user receives, in base units of outAsset, net of fees. */
  outAmount: bigint;
  /** Address that receives outAsset. Screened for compliance at quote time. */
  recipient: string;
  /** Epoch ms. The quote is valid up to and including this instant. */
  expiresAt: number;
  status: QuoteStatus;
}

export type TradeStatus = "PENDING" | "SENDING" | "SETTLED" | "FAILED";

/** Copies the quote's terms at the moment it was accepted. */
export interface Trade {
  id: string;
  quoteId: string;
  chain: Chain;
  inAsset: string;
  inAmount: bigint;
  outAsset: string;
  outAmount: bigint;
  recipient: string;
  status: TradeStatus;
  txHash?: string;
  failureReason?: string;
}

export interface QuoteRequest {
  chain: Chain;
  inAsset: string;
  outAsset: string;
  recipient: string;
  /** Set exactly one: the amount the user pays (exact-in) or receives (exact-out). */
  inAmount?: bigint;
  outAmount?: bigint;
}

export interface AcceptRequest {
  quoteId: string;
  idempotencyKey: string;
  /** Optional: some clients choose the destination wallet at execution time. */
  recipient?: string;
}
