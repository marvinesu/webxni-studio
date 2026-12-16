/// <reference types="node" />
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { handleRequest, type Env } from '../src/worker/router';

// Execute the real migration sequence and SQL locally. The shim only translates
// the D1 statement interface and its transactional batch semantics.
export function database() {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of readdirSync('migrations').filter(f => f.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync('migrations/' + file, 'utf8'));
  }
  const prepare = (sql: string, args: SQLInputValue[] = []) => {
    const statement = sqlite.prepare(sql);
    return {
      bind: (...params: SQLInputValue[]) => prepare(sql, params),
      first: async (field?: string) => {
        const row = statement.get(...args);
        return field ? row?.[field] ?? null : row ?? null;
      },
      all: async () => ({ results: statement.all(...args), success:true }),
      run: async () => ({ meta: statement.run(...args), success:true }),
    };
  };
  const db = {
    prepare,
    async batch(statements: ReturnType<typeof prepare>[]) {
      sqlite.exec('BEGIN');
      try {
        const result = [];
        for (const s of statements) result.push(await s.run());
        sqlite.exec('COMMIT');
        return result;
      } catch(error) {
        sqlite.exec('ROLLBACK'); throw error;
      }
    },
  } as unknown as D1Database;
  const env: Env = { APP_ENV:'test', WEBXNI_DB: db };
  async function api(path: string, user = 'user-webxni-admin', body?: unknown, headers: Record<string,string> = {}) {
    const request = new Request('http://localhost:3000/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      body: body instanceof FormData ? body : JSON.stringify(body),
      headers: {'x-webxni-test-user-id':user, ...(body instanceof FormData ? {} : {'content-type':'application/json'}), ...headers},
    });
    return handleRequest(request, env);
  }
  return { sqlite, db, env, api };
}
