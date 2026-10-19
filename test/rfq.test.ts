import { describe, expect, it } from "vitest";
import {
  acceptQuote,
  InsufficientInventoryError,
  QuoteExpiredError,
  QuoteNotOpenError,
} from "../src/accept.js";
import { Inventory } from "../src/inventory.js";
import { ComplianceError, createQuote } from "../src/quotes.js";
import { settleTrade } from "../src/settlement.js";
import { ONE_ETHER, setup } from "./fixtures.js";

const USER = "0xUser";
type Env = Awaited<ReturnType<typeof setup>>;

async function quoteWethToDai(env: Env, wethAmount = 2n * ONE_ETHER) {
  env.setMid("WETH", "DAI", 3000n);
  return createQuote(env.quoteDeps, {
    chain: "ethereum",
    inAsset: "WETH",
    outAsset: "DAI",
    inAmount: wethAmount,
    recipient: USER,
  });
}

describe("createQuote", () => {
  it("prices WETH -> DAI net of a 10bps fee", async () => {
    const env = await setup({ feeBps: 10 });
    const quote = await quoteWethToDai(env);
    // 2 WETH * 3000 = 6000 DAI gross, minus 6 DAI fee.
    expect(quote.outAmount).toBe(5994n * ONE_ETHER);
    expect(quote.status).toBe("OPEN");
    expect(quote.expiresAt).toBe(env.clock.now() + 15_000);
  });

  it("prices DAI -> WETH", async () => {
    const env = await setup({ feeBps: 0 });
    env.setMid("WETH", "DAI", 3000n);
    const quote = await createQuote(env.quoteDeps, {
      chain: "ethereum",
      inAsset: "DAI",
      outAsset: "WETH",
      inAmount: 6000n * ONE_ETHER,
      recipient: USER,
    });
    expect(quote.outAmount).toBe(2n * ONE_ETHER);
  });

  it("prices an exact-out quote: the user receives exactly outAmount", async () => {
    const env = await setup({ feeBps: 10 });
    env.setMid("WETH", "DAI", 3000n);
    const quote = await createQuote(env.quoteDeps, {
      chain: "ethereum",
      inAsset: "WETH",
      outAsset: "DAI",
      outAmount: 2997n * ONE_ETHER,
      recipient: USER,
    });
    // 2997 DAI net = 3000 DAI gross = 1 WETH.
    expect(quote.outAmount).toBe(2997n * ONE_ETHER);
    expect(quote.inAmount).toBe(ONE_ETHER);
  });

  it("refuses to quote for a blocked recipient", async () => {
    const env = await setup();
    env.blocked.add(USER);
    await expect(quoteWethToDai(env)).rejects.toBeInstanceOf(ComplianceError);
  });
});

describe("acceptQuote", () => {
  it("reserves inventory and creates a pending trade", async () => {
    const env = await setup();
    await env.fund("ethereum", "DAI", 10_000n * ONE_ETHER);
    const quote = await quoteWethToDai(env);

    const trade = await acceptQuote(env.acceptDeps, { quoteId: quote.id, idempotencyKey: "k1" });

    expect(trade.status).toBe("PENDING");
    expect(trade.recipient).toBe(USER);
    expect(env.settlementQueue.items).toEqual([trade.id]);
    const pos = await env.tables.positions.get(Inventory.key("ethereum", "DAI"));
    expect(pos?.available).toBe(10_000n * ONE_ETHER - quote.outAmount);
    expect(pos?.reserved).toBe(quote.outAmount);
  });

  it("returns the same trade when a request is retried with the same key", async () => {
    const env = await setup();
    await env.fund("ethereum", "DAI", 10_000n * ONE_ETHER);
    const quote = await quoteWethToDai(env);

    const first = await acceptQuote(env.acceptDeps, { quoteId: quote.id, idempotencyKey: "k1" });
    const retry = await acceptQuote(env.acceptDeps, { quoteId: quote.id, idempotencyKey: "k1" });

    expect(retry.id).toBe(first.id);
    expect(env.settlementQueue.items).toHaveLength(1);
  });

  it("rejects a second accept of the same quote", async () => {
    const env = await setup();
    await env.fund("ethereum", "DAI", 10_000n * ONE_ETHER);
    const quote = await quoteWethToDai(env);

    await acceptQuote(env.acceptDeps, { quoteId: quote.id, idempotencyKey: "k1" });
    await expect(
      acceptQuote(env.acceptDeps, { quoteId: quote.id, idempotencyKey: "k2" }),
    ).rejects.toBeInstanceOf(QuoteNotOpenError);
  });

  it("accepts up to and including expiresAt, and rejects after", async () => {
    const env = await setup();
    await env.fund("ethereum", "DAI", 10_000n * ONE_ETHER);
    const q1 = await quoteWethToDai(env);
    const q2 = await quoteWethToDai(env);

    env.clock.t = q1.expiresAt;
    await expect(acceptQuote(env.acceptDeps, { quoteId: q1.id, idempotencyKey: "k1" })).resolves.toBeDefined();

    env.clock.t = q2.expiresAt + 1;
    await expect(
      acceptQuote(env.acceptDeps, { quoteId: q2.id, idempotencyKey: "k2" }),
    ).rejects.toBeInstanceOf(QuoteExpiredError);
  });

  it("rejects when inventory cannot cover the quote", async () => {
    const env = await setup();
    await env.fund("ethereum", "DAI", 100n * ONE_ETHER);
    const quote = await quoteWethToDai(env);

    await expect(
      acceptQuote(env.acceptDeps, { quoteId: quote.id, idempotencyKey: "k1" }),
    ).rejects.toBeInstanceOf(InsufficientInventoryError);
  });
});

describe("settleTrade", () => {
  async function acceptedTrade() {
    const env = await setup();
    await env.fund("ethereum", "DAI", 10_000n * ONE_ETHER);
    const quote = await quoteWethToDai(env);
    const trade = await acceptQuote(env.acceptDeps, { quoteId: quote.id, idempotencyKey: "k1" });
    return { env, trade };
  }

  it("delivers the output asset and commits the reservation", async () => {
    const { env, trade } = await acceptedTrade();

    await settleTrade(env.settlementDeps, trade.id);

    const settled = await env.tables.trades.get(trade.id);
    expect(settled?.status).toBe("SETTLED");
    expect(env.chain.deliveredTo(USER)).toBe(trade.outAmount);
    const pos = await env.tables.positions.get(Inventory.key("ethereum", "DAI"));
    expect(pos?.reserved).toBe(0n);
    expect(pos?.available).toBe(10_000n * ONE_ETHER - trade.outAmount);
  });

  it("ignores a duplicate delivery of the same trade id", async () => {
    const { env, trade } = await acceptedTrade();

    await settleTrade(env.settlementDeps, trade.id);
    await settleTrade(env.settlementDeps, trade.id);

    expect(env.chain.deliveredTo(USER)).toBe(trade.outAmount);
  });

  it("refunds the user and releases inventory when the transfer reverts", async () => {
    const { env, trade } = await acceptedTrade();
    env.chain.script.push("revert");

    await settleTrade(env.settlementDeps, trade.id);

    const failed = await env.tables.trades.get(trade.id);
    expect(failed?.status).toBe("FAILED");
    expect(env.refundQueue.items).toHaveLength(1);
    expect(env.refundQueue.items[0]).toMatchObject({ tradeId: trade.id, to: USER, asset: "WETH" });
    expect(env.chain.deliveredTo(USER)).toBe(0n);
    const pos = await env.tables.positions.get(Inventory.key("ethereum", "DAI"));
    expect(pos?.available).toBe(10_000n * ONE_ETHER);
    expect(pos?.reserved).toBe(0n);
  });
});
