import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve as resolvePath } from 'node:path';

/**
 * 检查每个源模块是否至少被一个测试「可达」。
 *
 * 做法：从测试文件里的 import/require 说明符出发，解析真实路径（相对路径、
 * @lintwiki/* 别名的 .ts / .tsx / index），再做传递闭包，得到测试可达的模块集合。
 *
 * 早先的实现是「测试全文里是否出现过文件名子串」：注释里提一句就算覆盖，
 * 且 `app.ts` 这种短名结构性必过——等于只防手滑，不防假绿。
 * 现在只有真实引用链才算数；没写测试却靠 index.ts 间接带上的模块也仍然算覆盖，
 * 因为那确实是执行路径的一部分。
 *
 * 目的不是覆盖率，而是避免新增模块完全没有测试入口。
 *
 * 已知可豁免：入口文件（index.ts / main.ts）、纯类型声明文件。
 */

const root = process.cwd();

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

const PACKAGE_ROOTS = {
  '@lintwiki/core': 'packages/core/src',
  '@lintwiki/storage': 'packages/storage/src',
  '@lintwiki/llm': 'packages/llm/src',
};

/**
 * 纯类型文件：没有运行时代码，不要求测试引用。
 * React 组件（.tsx）也不要求：项目约束是「Web 层只覆盖无需 DOM 的纯逻辑」，
 * 在这里检查它们只会逼出无法落地的测试。
 */
const TYPE_ONLY = new Set(['types.ts']);

/** 说明符提取：覆盖副作用 import、from、动态 import() 与 require()。 */
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s*)['"]([^'"]+)['"]/gm;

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

/** 把说明符解析成磁盘上的真实文件；解析不到返回 undefined（外部包等）。 */
function resolveSpecifier(specifier, fromFile) {
  let base;
  const packageName = Object.keys(PACKAGE_ROOTS).find(
    (name) => specifier === name || specifier.startsWith(`${name}/`),
  );
  if (packageName !== undefined) {
    base = join(root, PACKAGE_ROOTS[packageName], specifier.slice(packageName.length + 1));
  } else if (specifier.startsWith('.')) {
    base = resolvePath(dirname(fromFile), specifier);
  } else {
    return undefined;
  }

  // NodeNext 风格的相对导入写作 './app.js'，磁盘上是 app.ts：优先尝试去 .js 的形态。
  const withoutJs = base.replace(/\.jsx?$/, '');
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${withoutJs}.ts`, `${withoutJs}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx'), join(withoutJs, 'index.ts')]) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // 继续尝试下一个候选。
    }
  }
  return undefined;
}

function specifiers(file) {
  const code = readFileSync(file, 'utf8');
  const result = [];
  for (const match of code.matchAll(SPECIFIER)) {
    if (match[1] !== undefined) result.push(match[1]);
  }
  return result;
}

/** 从测试文件出发的传递闭包。 */
function reachableFrom(testFiles) {
  const seen = new Set();
  const queue = [...testFiles];
  while (queue.length > 0) {
    const file = queue.pop();
    for (const specifier of specifiers(file)) {
      const resolved = resolveSpecifier(specifier, file);
      if (resolved === undefined || seen.has(resolved)) continue;
      seen.add(resolved);
      queue.push(resolved);
    }
  }
  return seen;
}

function main() {
  const sources = SOURCE_DIRS.flatMap((dir) => walk(dir).map((file) => ({ dir, file })));
  const testFiles = TEST_DIRS.flatMap((dir) => walk(dir, { excludeTests: false }));
  if (testFiles.length === 0) {
    console.error('找不到任何测试文件，检查路径配置。');
    process.exitCode = 1;
    return;
  }

  const reachable = reachableFrom(testFiles);
  const uncovered = [];
  for (const { file } of sources) {
    if (basename(file) === 'index.ts' || basename(file) === 'main.ts') continue;
    if (TYPE_ONLY.has(basename(file))) continue;
    if (!reachable.has(resolvePath(file))) uncovered.push(file);
  }

  console.log(`测试文件 ${testFiles.length} 个，源文件 ${sources.length} 个，测试可达 ${reachable.size} 个模块。`);
  if (uncovered.length === 0) {
    console.log('每个源文件都至少被一个测试可达。');
    return;
  }
  console.error('\n以下源文件没有被任何测试引用：');
  for (const file of uncovered) console.error(`  - ${file}`);
  console.error('\n请补测试，或明确说明为何不需要（例如纯类型文件加入 TYPE_ONLY）。');
  process.exitCode = 1;
}

main();
