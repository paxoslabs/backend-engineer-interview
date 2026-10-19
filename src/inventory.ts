import { Table } from "./store.js";
import type { Chain } from "./types.js";

/**
 * House inventory per (chain, asset), in base units.
 *
 *   available: free to back new quotes
 *   reserved:  promised to accepted trades that have not settled yet
 *
 * Lifecycle: reserve() on accept, then commit() once the transfer has left
 * our wallet, or release() if the transfer did not happen.
 */
export interface Position {
  id: string;
  available: bigint;
  reserved: bigint;
}

export class Inventory {
  constructor(private readonly positions: Table<Position>) {}

  static key(chain: Chain, asset: string): string {
    return `${chain}:${asset}`;
  }

  async available(chain: Chain, asset: string): Promise<bigint> {
    const pos = await this.mustGet(chain, asset);
    return pos.available;
  }

  async reserve(chain: Chain, asset: string, amount: bigint): Promise<void> {
    const pos = await this.mustGet(chain, asset);
    await this.positions.update(pos.id, {
      available: pos.available - amount,
      reserved: pos.reserved + amount,
    });
  }

  async commit(chain: Chain, asset: string, amount: bigint): Promise<void> {
    const pos = await this.mustGet(chain, asset);
    await this.positions.update(pos.id, {
      reserved: pos.reserved - amount,
    });
  }

  async release(chain: Chain, asset: string, amount: bigint): Promise<void> {
    const pos = await this.mustGet(chain, asset);
    await this.positions.update(pos.id, {
      available: pos.available + amount,
      reserved: pos.reserved - amount,
    });
  }

  private async mustGet(chain: Chain, asset: string): Promise<Position> {
    const pos = await this.positions.get(Inventory.key(chain, asset));
    if (!pos) throw new Error(`no inventory position for ${asset} on ${chain}`);
    return pos;
  }
}
