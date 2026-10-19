import { randomUUID } from "node:crypto";
import type { AssetRegistry, Clock, ComplianceScreen, PriceFeed } from "./deps.js";
import { withRetry } from "./retry.js";
import { Table } from "./store.js";
import type { Quote, QuoteRequest } from "./types.js";
import { BPS, mulDiv, mulDivUp, PRICE_SCALE, rescale } from "./units.js";

export interface QuoteConfig {
  ttlMs: number;
  feeBps: number;
  /** Distance of our bid and ask from mid, in bps. */
  spreadBps: number;
  /** Prices older than this must not be quoted. */
  maxPriceAgeMs: number;
}

export interface QuoteDeps {
  quotes: Table<Quote>;
  assets: AssetRegistry;
  prices: PriceFeed;
  compliance: ComplianceScreen;
  clock: Clock;
  config: QuoteConfig;
}

type Leg = Pick<QuoteRequest, "chain" | "inAsset" | "outAsset">;

export class ComplianceError extends Error {}
export class InvalidRequestError extends Error {}
export class StalePriceError extends Error {}

export async function createQuote(deps: QuoteDeps, req: QuoteRequest): Promise<Quote> {
  const amount = req.inAmount ?? req.outAmount;
  if (amount === undefined || (req.inAmount !== undefined && req.outAmount !== undefined)) {
    throw new InvalidRequestError("set exactly one of inAmount and outAmount");
  }
  if (amount <= 0n) throw new InvalidRequestError("amount must be positive");
  if (req.inAsset === req.outAsset) throw new InvalidRequestError("inAsset and outAsset must differ");
  if (await deps.compliance.isBlocked(req.recipient)) {
    throw new ComplianceError(`recipient ${req.recipient} is blocked`);
  }

  const inAmount = req.inAmount ?? (await quoteExactOut(deps, req, amount));
  const outAmount = req.outAmount ?? (await quoteExactIn(deps, req, amount));
  if (outAmount <= 0n) throw new InvalidRequestError("trade too small");

  const quote: Quote = {
    id: randomUUID(),
    chain: req.chain,
    inAsset: req.inAsset,
    outAsset: req.outAsset,
    inAmount,
    outAmount,
    recipient: req.recipient,
    expiresAt: deps.clock.now() + deps.config.ttlMs,
    status: "OPEN",
  };
  await deps.quotes.insert(quote);
  return quote;
}

/** What the user receives, net of fees, for paying exactly `inAmount`. */
export async function quoteExactIn(deps: QuoteDeps, leg: Leg, inAmount: bigint): Promise<bigint> {
  const gross = (await market(deps, leg)).toOut(inAmount);
  return gross - mulDivUp(gross, BigInt(deps.config.feeBps), BPS);
}

/** What the user pays to receive exactly `outAmount`, net of fees. */
async function quoteExactOut(deps: QuoteDeps, leg: Leg, outAmount: bigint): Promise<bigint> {
  // Gross up, so that gross - fee == outAmount.
  const gross = mulDiv(outAmount, BPS, BPS - BigInt(deps.config.feeBps));
  return (await market(deps, leg)).toIn(gross);
}

async function market(deps: QuoteDeps, leg: Leg) {
  const { assets, clock, config } = deps;
  const inMeta = assets.get(leg.chain, leg.inAsset);
  const outMeta = assets.get(leg.chain, leg.outAsset);
  const { base, quote } = assets.pair(leg.chain, leg.inAsset, leg.outAsset);

  const mid = await withRetry(() => deps.prices.getMid(leg.chain, base, quote));
  if (mid.updatedAt - clock.now() > config.maxPriceAgeMs) throw new StalePriceError(`${base}/${quote}`);

  // Our two-sided market around mid: we buy base at the bid and sell base at the ask.
  const spread = BigInt(config.spreadBps);
  const bid = mulDiv(mid.price, BPS - spread, BPS);
  const ask = mulDiv(mid.price, BPS + spread, BPS);
  const userBuysBase = leg.outAsset === base;
  const price = userBuysBase ? bid : ask;

  return {
    toOut(amountIn: bigint): bigint {
      // Output value, still at the input asset's precision.
      const value = userBuysBase ? mulDiv(amountIn, PRICE_SCALE, price) : mulDiv(amountIn, price, PRICE_SCALE);
      return rescale(value, outMeta.decimals, inMeta.decimals);
    },
    toIn(amountOut: bigint): bigint {
      // Input value, still at the output asset's precision.
      const value = userBuysBase ? mulDiv(amountOut, price, PRICE_SCALE) : mulDiv(amountOut, PRICE_SCALE, price);
      return rescale(value, outMeta.decimals, inMeta.decimals);
    },
  };
}
