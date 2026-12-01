import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

/**
 * 检查每个源文件是否至少被一个测试文件引用。
 *
 * 判定方式是「测试代码里出现过该模块的文件名（不含扩展名）」：
 * 这是保守检查 —— 通过 import 路径间接引用也算，写错名字或零引用会被抓出来。
 * 目的不是覆盖率，而是避免新增模块完全没有测试入口。
 *
 * 已知可豁免：入口文件（index.ts / main.ts）、纯类型声明文件。
 */

const SOURCE_DIRS = [
  'packages/core/src',
  'packages/storage/src',
  'packages/llm/src',
  'apps/server/src',
  'apps/cli/src',
  'apps/web/src',
];

const TEST_DIRS = [
  'packages/core/tests',
  'packages/storage/tests',
  'packages/llm/tests',
  'apps/server/tests',
  'apps/cli/tests',
  'apps/web/tests',
];

/**
 * 纯类型文件：没有运行时代码，不要求测试引用。
 * React 组件（.tsx）也不要求：项目约束是「Web 层只覆盖无需 DOM 的纯逻辑」，
 * 在这里检查它们只会逼出无法落地的测试。
 */
const TYPE_ONLY = new Set(['types.ts']);

function walk(directory, options = { excludeTests: true }, out = []) {
  if (!existsSync(directory)) return out;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (options.excludeTests && entry.name === 'tests') continue;
      walk(full, options, out);
      continue;
    }
    // 只查 .ts：.tsx 是 React 组件，按项目约束不要求单测。
    if (!entry.name.endsWith('.ts')) continue;
    out.push(full);
  }
  return out;
}

function main() {
  const sources = SOURCE_DIRS.flatMap((dir) => walk(dir));
  const testFiles = TEST_DIRS.flatMap((dir) => walk(dir, { excludeTests: false }));
  if (testFiles.length === 0) {
    console.error('找不到任何测试文件，检查路径配置。');
    process.exitCode = 1;
    return;
  }

  const testCode = testFiles.map((file) => readFileSync(file, 'utf8')).join('\n');
  const uncovered = sources.filter((file) => {
    const name = basename(file).replace(/\.ts$/, '');
    if (name === 'index' || name === 'main') return false;
    if (TYPE_ONLY.has(basename(file))) return false;
    return !testCode.includes(name);
  });

  console.log(`测试文件 ${testFiles.length} 个，源文件 ${sources.length} 个。`);
  if (uncovered.length === 0) {
    console.log('每个源文件都至少被一个测试引用。');
    return;
  }
  console.error('\n以下源文件没有被任何测试引用：');
  for (const file of uncovered) console.error(`  - ${file}`);
  console.error('\n请补测试，或明确说明为何不需要（例如纯类型文件加入 TYPE_ONLY）。');
  process.exitCode = 1;
}

main();
