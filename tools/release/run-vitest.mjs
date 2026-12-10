#!/usr/bin/env node
/**
 * 跑 vitest，失败时把完整输出落到 logs/ 并自动重跑一次判定偶发。
 *
 * 动机：偶发失败如果没留下详情，就永远只能靠猜。这里不改退出码语义——
 * 首次失败即失败，重跑通过**不**把结果变成成功，偶发也是缺陷。
 */
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const vitestBin = join(projectRoot, 'node_modules', 'vitest', 'vitest.mjs');
const extraArgs = process.argv.slice(2);

function stamp(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-');
}

function runVitest({ forward }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [vitestBin, 'run', ...extraArgs], {
      cwd: projectRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const relay = (chunk, target) => {
      const text = chunk.toString();
      output += text;
      if (forward) target.write(text);
    };
    child.stdout.on('data', (chunk) => relay(chunk, process.stdout));
    child.stderr.on('data', (chunk) => relay(chunk, process.stderr));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, output }));
  });
}

/** vitest 的失败列表标题行形如 ` FAIL  apps/cli/tests/x.test.ts > 用例名`。 */
export function firstFailureFile(output) {
  for (const match of output.matchAll(/^\s*FAIL\s+(\S+)/gm)) {
    if (match[1]?.length) return match[1];
  }
  return undefined;
}

function buildReport({ first, second, startedAt, finishedAt }) {
  const flaky = second.code === 0;
  const reproduce = firstFailureFile(first.output);
  const verdict = flaky
    ? '偶发（重跑通过）——仍然是缺陷，只是这次没复现'
    : '稳定失败（重跑仍失败）';
  const lines = [
    `# vitest 失败报告`,
    ``,
    `- 时间：${startedAt} → ${finishedAt}`,
    `- 平台：${process.platform} ${process.arch}`,
    `- Node：${process.version}`,
    `- 首次退出码：${first.code}`,
    `- 重跑退出码：${second.code}`,
    `- 判定：${verdict}`,
    ...(reproduce ? ['', `复现：corepack pnpm exec vitest run ${reproduce}`] : []),
    ``,
    `## 首次输出`,
    ``,
    '```text',
    first.output.trimEnd(),
    '```',
    ``,
    `## 重跑输出`,
    ``,
    '```text',
    second.output.trimEnd(),
    '```',
    '',
  ];
  return { text: lines.join('\n'), flaky, reproduce, verdict };
}

async function main() {
  const startedAt = stamp();
  const first = await runVitest({ forward: true });
  if (first.code === 0) return 0;

  process.stdout.write('\n首次失败，重跑一次以判断是否偶发…\n');
  const second = await runVitest({ forward: false });
  const finishedAt = stamp();
  const { text, flaky, reproduce, verdict } = buildReport({ first, second, startedAt, finishedAt });

  const dir = join(projectRoot, 'logs');
  await mkdir(dir, { recursive: true });
  const path = join(dir, `vitest-fail-${finishedAt}.log`);
  await writeFile(path, text, 'utf8');

  const relative = path.slice(projectRoot.length + 1).split('\\').join('/');
  process.stdout.write(`\n测试失败。日志：${relative}\n`);
  if (reproduce) process.stdout.write(`复现：corepack pnpm exec vitest run ${reproduce}\n`);
  process.stdout.write(`判定：${verdict}${flaky ? '（退出码仍按失败返回）' : ''}\n`);
  return first.code;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    process.stderr.write(`运行 vitest 失败：${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  },
);
