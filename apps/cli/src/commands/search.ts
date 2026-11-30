import { join } from 'node:path';
import { buildMatchQuery, toHits } from '@lintwiki/core';
import { SqliteStore } from '@lintwiki/storage';

export interface SearchOptions {
  cwd: string;
  query: string;
  json?: boolean;
  out: (text: string) => void;
  err: (text: string) => void;
}

export async function runSearchCommand(options: SearchOptions): Promise<number> {
  const query = options.query.trim();
  if (!query) {
    options.err('请指定搜索词。\n');
    return 2;
  }

  const match = buildMatchQuery(query);
  if (!match) {
    if (options.json) options.out(`${JSON.stringify({ query, hits: [] })}\n`);
    else options.out('没有有效的搜索词。\n');
    return 0;
  }

  const store = new SqliteStore({ filename: join(options.cwd, '.lintwiki', 'index.sqlite') });
  try {
    const hits = toHits(await store.searchPages(match), query);
    if (options.json) {
      options.out(`${JSON.stringify({ query, hits }, null, 2)}\n`);
      return 0;
    }
    if (hits.length === 0) {
      options.out('没有找到匹配页面。\n');
      return 0;
    }
    for (const hit of hits) {
      options.out(`${hit.pageKey}  ${hit.path}\n  ${hit.snippet}\n`);
    }
    return 0;
  } finally {
    await store.close();
  }
}
