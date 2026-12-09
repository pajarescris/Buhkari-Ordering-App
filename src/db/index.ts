import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

const TRANSIENT_SQL_CODES = new Set([
  'ENOENT',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  '57P01',
  '57P02',
  '57P03',
  '08000',
  '08003',
  '08006',
]);

function isTransientSqlConnectError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string; cause?: unknown };
  if (e.code && TRANSIENT_SQL_CODES.has(e.code)) return true;
  const msg = String(e.message || '');
  if (
    msg.includes('ENOENT') ||
    msg.includes('ECONNREFUSED') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('EPIPE') ||
    msg.includes('Connection terminated unexpectedly') ||
    msg.includes('terminating connection') ||
    msg.includes('the database system is starting up') ||
    msg.includes('Client has encountered a connection error')
  ) {
    return true;
  }
  if (e.cause && e.cause !== err) {
    return isTransientSqlConnectError(e.cause);
  }
  return false;
}

const RETRY_DELAYS_MS = [350, 750, 1500, 2500];

async function runWithTransientSqlRetry<T>(fn: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt >= RETRY_DELAYS_MS.length || !isTransientSqlConnectError(err)) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
    }
  }
  throw lastError;
}

export const createPool = () => {
  if (!global._postgresPool) {
    const rawPool = new Pool({
      host: process.env.SQL_HOST,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      max: 10,
      idleTimeoutMillis: 20000,
      connectionTimeoutMillis: 15000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
      allowExitOnIdle: true,
    });

    // Cloud SQL Developer Edition scales to zero when idle and Auth Proxy sockets may take
    // 1–3s to appear on cold start; retry transient connection errors transparently.
    const originalQuery = rawPool.query.bind(rawPool);
    rawPool.query = ((...args: unknown[]) => {
      const hasCallback = typeof args[args.length - 1] === 'function';
      if (hasCallback) {
        return (originalQuery as (...a: unknown[]) => unknown)(...args);
      }
      return runWithTransientSqlRetry(() =>
        (originalQuery as (...a: unknown[]) => Promise<unknown>)(...args)
      );
    }) as typeof rawPool.query;

    const originalConnect = rawPool.connect.bind(rawPool);
    rawPool.connect = ((...args: unknown[]) => {
      const hasCallback = typeof args[0] === 'function';
      if (hasCallback) {
        return (originalConnect as (...a: unknown[]) => unknown)(...args);
      }
      return runWithTransientSqlRetry(() =>
        (originalConnect as () => Promise<unknown>)()
      );
    }) as typeof rawPool.connect;

    rawPool.on('error', (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg.includes('Connection terminated unexpectedly') ||
        msg.includes('terminating connection') ||
        msg.includes('ECONNRESET') ||
        msg.includes('EPIPE') ||
        msg.includes('ENOENT')
      ) {
        return;
      }
      console.warn('SQL pool idle client warning:', msg);
    });

    global._postgresPool = rawPool;
  }
  return global._postgresPool;
};

const pool = createPool();

export const sqlDb = drizzle(pool, { schema });
