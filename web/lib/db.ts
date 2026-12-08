import { Pool } from 'pg';
import { config } from '@/lib/config';

export type Row = Record<string, any>;
export type QueryResult<T extends Row = Row> = { rows: T[]; rowCount: number };

/** O que o código de dados precisa de um banco. Implementado por `pg` (produção) e PGlite (testes). */
export interface Queryable {
  query<T extends Row = Row>(text: string, params?: unknown[]): Promise<QueryResult<T>>;
}

export interface Db extends Queryable {
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
}

type Globals = typeof globalThis & { __dpcPool?: Pool; __dpcDb?: Db; __dpcSchema?: Promise<void> };
const globals = globalThis as Globals;

function createPgDb(): Db {
  const url = config.databaseUrl;
  if (!url) throw new Error('DATABASE_URL não está configurada (use o Postgres da integração Neon/Vercel).');
  // Em funções serverless cada instância precisa de poucas conexões; o Neon/pgbouncer cuida do resto.
  const pool = globals.__dpcPool ?? new Pool({ connectionString: url, max: 3, idleTimeoutMillis: 20_000, connectionTimeoutMillis: 10_000 });
  globals.__dpcPool = pool;

  /**
   * Se uma tabela não existe (42P01) apesar de o esquema já ter sido aplicado nesta instância (banco recriado,
   * DATABASE_URL trocada), aplica o esquema de novo e repete a operação uma vez.
   */
  async function withSchemaRepair<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if ((error as { code?: string })?.code !== '42P01') throw error;
      console.warn('Tabela ausente no banco; aplicando o esquema de novo e repetindo a operação.');
      const { applySchema } = await import('@/lib/schema');
      globals.__dpcSchema = undefined;
      await applySchema(rawDb);
      return operation();
    }
  }

  const rawDb: Db = {
    async query(text, params) {
      const result = await pool.query(text, params as any[]);
      return { rows: result.rows, rowCount: result.rowCount ?? 0 };
    },
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const tx: Queryable = {
          async query(text, params) {
            const result = await client.query(text, params as any[]);
            return { rows: result.rows, rowCount: result.rowCount ?? 0 };
          }
        };
        const value = await fn(tx);
        await client.query('COMMIT');
        return value;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    }
  };
  return {
    query: (text, params) => withSchemaRepair(() => rawDb.query(text, params)),
    transaction: (fn) => withSchemaRepair(() => rawDb.transaction(fn))
  };
}

/** Só para testes: troca o banco (por exemplo, por PGlite em memória). */
export function setDbForTests(db: Db | null): void {
  globals.__dpcDb = db ?? undefined;
  globals.__dpcSchema = undefined;
}

export function getDb(): Db {
  globals.__dpcDb ??= createPgDb();
  return globals.__dpcDb;
}

/** Encerra o pool (scripts de linha de comando precisam disso para o processo terminar). */
export async function closeDb(): Promise<void> {
  const pool = globals.__dpcPool;
  globals.__dpcPool = undefined;
  globals.__dpcDb = undefined;
  await pool?.end();
}
