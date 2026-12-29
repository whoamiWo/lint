/**
 * 打包：esbuild 单文件 bundle + 本机 node.exe + Web 构建产物 + 启动脚本。
 * 产物：dist-portable/（ZIP 绿色包内容）
 *
 * 不依赖外网，也不承诺单 exe（见 tools/spike-package/RESULT.md）。
 */
import { build } from 'esbuild';
import { copyFile, cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const outDir = join(root, 'dist-portable');
const webDist = join(root, 'apps', 'web', 'dist');

async function main() {
  if (!existsSync(webDist)) {
    throw new Error('缺少 Web 构建产物。请先运行：pnpm --filter @lintwiki/web build');
  }

  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  await build({
    entryPoints: [join(root, 'apps/cli/src/main.ts')],
    outfile: join(outDir, 'lintwiki.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    external: ['node:sqlite'],
    logLevel: 'warning',
    banner: {
      js: "import{createRequire as __cr}from'node:module';const require=__cr(import.meta.url);",
    },
  });

  await copyFile(process.execPath, join(outDir, 'node.exe'));
  await cp(webDist, join(outDir, 'web'), { recursive: true });

  await writeFile(
    join(outDir, 'LintWiki.cmd'),
    [
      '@echo off',
      'setlocal',
      'chcp 65001 >nul',
      'cd /d "%~dp0"',
      'if not exist "LintWiki-Workspace" mkdir "LintWiki-Workspace"',
      '"%~dp0node.exe" "%~dp0lintwiki.mjs" serve --self-check --root "%~dp0LintWiki-Workspace" --web-root "%~dp0web"',
      'if errorlevel 1 (',
      '  echo.',
      '  echo 自检未通过，LintWiki 未启动。请按上面的提示处理后重试。',
      '  pause',
      '  exit /b 1',
      ')',
      '"%~dp0node.exe" "%~dp0lintwiki.mjs" serve --root "%~dp0LintWiki-Workspace" --web-root "%~dp0web" %*',
      'pause',
      '',
    ].join('\r\n'),
    'utf8',
  );

  // 文件名用 ASCII：ZIP 内的中文文件名依赖 UTF-8 标志位，
  // 不同解压工具（Info-ZIP、部分第三方压缩软件）会当成本地代码页解析，
  // 解压后变成「Þ笵úÇ.cmd」这类乱码文件。内容仍是中文，不影响使用。
  await writeFile(
    join(outDir, 'SelfCheck.cmd'),
    [
      '@echo off',
      'setlocal',
      'chcp 65001 >nul',
      'cd /d "%~dp0"',
      'echo LintWiki 自检（只读，不会修改你的文件）',
      '"%~dp0node.exe" "%~dp0lintwiki.mjs" serve --self-check --root "%~dp0LintWiki-Workspace" --web-root "%~dp0web"',
      'pause',
      '',
    ].join('\r\n'),
    'utf8',
  );

  const appVersion = execFileSync(join(outDir, 'node.exe'), [join(outDir, 'lintwiki.mjs'), '--version'], {
    encoding: 'utf8',
  }).trim();
  const { readdirSync } = await import('node:fs');
  const manifest = {
    app: appVersion,
    node: process.version,
    builtAt: new Date().toISOString(),
    webEntries: readdirSync(join(outDir, 'web')).length,
  };
  await writeFile(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  const check = await import('./self-check.mjs');
  await check.default(outDir);
}

void main().catch((error) => {
  console.error('打包失败：', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
