/**
 * 确定性 fixture 生成器。
 * 用途：为后续扫描/增量测试提供稳定输入，避免测试依赖随机内容。
 * 运行：pnpm fixture --out <目录> --count <数量> [--seed <种子>]
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const TOPICS = ['decision', 'runbook', 'incident', 'design', 'glossary'];
const SUBJECTS = ['缓存', '鉴权', '索引', '同步', '限流', '迁移'];

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function pick<T>(random: () => number, items: readonly T[]): T {
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) throw new Error('空候选集合无法取样。');
  return item;
}

export function renderFixture(
  index: number,
  random: () => number,
  options?: { topic?: string; linkTarget?: string },
): string {
  const topic = options?.topic ?? pick(random, TOPICS);
  const subject = pick(random, SUBJECTS);
  const title = `${subject}${topic === 'decision' ? '决策' : topic === 'incident' ? '复盘' : '说明'} ${index}`;
  const pageKey = `${topic}/note-${index}`;

  return [
    '---',
    `title: ${title}`,
    `wiki_page: ${pageKey}`,
    `tags: [fixture, ${topic}]`,
    '---',
    '',
    `# ${title}`,
    '',
    `关于${subject}的第一条说明。`,
    '',
    '## 要点',
    '',
    `- ${subject}需要显式配置。`,
    `- ${subject}的变更必须记录来源。`,
    '',
    '## 关联',
    '',
    // 关联链接必须指向目标页实际的 pageKey（topic 由目标文件的 index 决定），
    // 否则生成的 fixture 自带一堆 LINK_BROKEN，干扰 lint 基准。
    `参见 [[${options?.linkTarget ?? `${topic}/note-${(index + 1) % 40}`}]]。`,
    '',
  ].join('\n');
}

export interface FixtureOptions {
  outDir: string;
  count: number;
  seed?: number;
}

export async function generateFixtures(options: FixtureOptions): Promise<string[]> {
  const random = lcg(options.seed ?? 20240101);
  await mkdir(options.outDir, { recursive: true });
  const paths: string[] = [];

  // topic 按 index 确定性轮转：链接目标页的 topic 可由此反推，链接永远可解析。
  const topicAt = (i: number): string => {
    const topic = TOPICS[i % TOPICS.length];
    if (topic === undefined) throw new Error('主题列表为空。');
    return topic;
  };

  for (let index = 0; index < options.count; index += 1) {
    const relative = `note-${index}.md`;
    const absolute = join(options.outDir, relative);
    const next = index === options.count - 1 ? 0 : index + 1;
    const content = renderFixture(index, random, {
      topic: topicAt(index),
      linkTarget: `${topicAt(next)}/note-${next}`,
    });
    await writeFile(absolute, content, 'utf8');
    paths.push(absolute);
  }

  return paths;
}

function readFlag(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  if (index === -1) return undefined;
  return args[index + 1];
}

async function main(): Promise<void> {
  const outDir = readFlag(process.argv.slice(2), 'out');
  if (!outDir) {
    console.error('用法：pnpm fixture --out <目录> --count <数量> [--seed <种子>]');
    process.exitCode = 2;
    return;
  }

  const count = Number(readFlag(process.argv.slice(2), 'count') ?? 10);
  if (!Number.isInteger(count) || count < 1) {
    console.error('--count 必须是正整数。');
    process.exitCode = 2;
    return;
  }

  const seedRaw = readFlag(process.argv.slice(2), 'seed');
  const seed = seedRaw === undefined ? undefined : Number(seedRaw);
  if (seed !== undefined && !Number.isInteger(seed)) {
    console.error('--seed 必须是整数。');
    process.exitCode = 2;
    return;
  }

  const paths = await generateFixtures({ outDir, count, ...(seed === undefined ? {} : { seed }) });
  console.log(`已生成 ${paths.length} 个 fixture 文件：${outDir}`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replaceAll('\\', '/')}`).href) {
  void main();
}
