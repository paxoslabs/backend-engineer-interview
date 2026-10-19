/**
 * Stand-in for the service's database (Postgres in production).
 *
 * Every method is one round-trip to the database. Treat each method call as a
 * single SQL statement, and treat the `await` between two calls as the gap
 * between two separate statements, during which other requests run.
 *
 *   get       -> SELECT * FROM t WHERE id = $1
 *   insert    -> INSERT INTO t ...            (fails if id exists)
 *   update    -> UPDATE t SET ... WHERE id = $1
 *   updateIf  -> UPDATE t SET ... WHERE id = $1 AND <predicate>
 *                Single atomic statement. Returns true if a row was updated.
 */

const roundTrip = () => new Promise<void>((resolve) => setImmediate(resolve));

type Patch<T> = Partial<T> | ((row: T) => Partial<T>);

export class Table<T extends { id: string }> {
  private rows = new Map<string, T>();

  async get(id: string): Promise<T | undefined> {
    await roundTrip();
    const row = this.rows.get(id);
    return row ? { ...row } : undefined;
  }

  async insert(row: T): Promise<void> {
    await roundTrip();
    if (this.rows.has(row.id)) throw new Error(`duplicate id: ${row.id}`);
    this.rows.set(row.id, { ...row });
  }

  async update(id: string, patch: Patch<T>): Promise<void> {
    await roundTrip();
    const row = this.rows.get(id);
    if (!row) throw new Error(`not found: ${id}`);
    this.rows.set(id, { ...row, ...resolvePatch(patch, row) });
  }

  async updateIf(id: string, predicate: (row: T) => boolean, patch: Patch<T>): Promise<boolean> {
    await roundTrip();
    const row = this.rows.get(id);
    if (!row || !predicate(row)) return false;
    this.rows.set(id, { ...row, ...resolvePatch(patch, row) });
    return true;
  }
}

function resolvePatch<T>(patch: Patch<T>, row: T): Partial<T> {
  return typeof patch === "function" ? patch({ ...row }) : patch;
}
