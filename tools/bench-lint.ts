import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseConfig } from '@lintwiki/core/config/schema';
import { runLintSuite } from '@lintwiki/core/lint/run-suite';
import { SqliteStore } from '@lintwiki/storage/store';

async function main(): Promise<void> {
  const count = Number(process.argv[2] ?? 1000);
  const root = join(process.cwd(), '.bench-lint');
  await rm(root, { recursive: true, force: true });
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));

  for (let index = 0; index < count; index += 1) {
    const content = `# Page ${index}\n\n<!-- wiki:auto:start key=summary -->\n来源：\`source-${index}.md\`\n<!-- wiki:auto:end key=summary -->\n\n<!-- wiki:auto:start key=entries -->\n- 条目 ${index}。（来源：\`source-${index}.md:1\`）\n<!-- wiki:auto:end key=entries -->\n`;
    await writeFile(join(root, 'wiki', `page-${index}.md`), content);
  }

  const config = parseConfig({ sources: join(root, 'sources'), wiki: join(root, 'wiki') });
  const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
  const started = performance.now();
  const result = await runLintSuite({ config, store, baseDir: root });
  const elapsed = performance.now() - started;
  console.log(JSON.stringify({ pages: result.checkedPages, elapsedMs: Math.round(elapsed), avgMsPerPage: Number((elapsed / result.checkedPages).toFixed(3)) }, null, 2));
  await store.close();
  await rm(root, { recursive: true, force: true });
}

void main();
