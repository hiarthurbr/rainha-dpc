import { PGlite } from '@electric-sql/pglite';
import type { Db, Queryable } from '@/lib/db';

/** Postgres de verdade (WASM, em memória) para os testes: mesmo SQL e mesmos tipos de produção. */
export async function createTestDb(): Promise<Db & { close(): Promise<void> }> {
  const pg = new PGlite();
  await pg.waitReady;
  const wrap = (target: { query: PGlite['query'] }): Queryable => ({
    async query(text, params) {
      const result: any = await target.query(text, params as any[]);
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
    }
  });
  return {
    ...wrap(pg),
    async transaction(fn) {
      return pg.transaction(async (tx) => fn(wrap(tx as any)));
    },
    async close() {
      await pg.close();
    }
  };
}
