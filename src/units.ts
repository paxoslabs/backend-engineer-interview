export const PRICE_SCALE = 10n ** 18n;
export const BPS = 10_000n;

/**
 * floor(a * b / d).
 *
 * Every amount we quote is rounded down. A quote must never promise more
 * than the price supports; the sub-unit remainder stays with the house.
 */
export function mulDiv(a: bigint, b: bigint, d: bigint): bigint {
  return (a * b) / d;
}

/** ceil(a * b / d). */
export function mulDivUp(a: bigint, b: bigint, d: bigint): bigint {
  return (a * b + d - 1n) / d;
}

/**
 * Re-expresses an amount from one decimal precision to another.
 * e.g. rescale(1_500000n, 6, 18) === 1_500000000000000000n
 *
 * Scaling down truncates (rounds toward zero), consistent with mulDiv.
 */
export function rescale(amount: bigint, fromDecimals: number, toDecimals: number): bigint {
  if (toDecimals >= fromDecimals) return amount * 10n ** BigInt(toDecimals - fromDecimals);
  return amount / 10n ** BigInt(fromDecimals - toDecimals);
}
