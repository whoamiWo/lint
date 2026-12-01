import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';

/**
 * 生成发布 ZIP 与 SHA256。
 *
 * 压缩用系统自带能力，不引入第三方包：
 * - Windows：PowerShell Compress-Archive（解压到资源管理器不会出现文件名乱码）；
 * - 其他平台：tar -a（bsdtar 能按扩展名生成 zip）。
 * 自己拼 ZIP 字节也能跑，但中文文件名的 UTF-8 标志位常被解压工具忽略
 * （实测 Info-ZIP 会把 `自检.cmd` 解成 `Þ笵úÇ.cmd`），所以交给系统工具。
 */

const root = process.cwd();
const sourceDir = join(root, 'dist-portable');
const releaseDir = join(root, 'dist-release');
const SKIP = new Set(['LintWiki-Workspace']);

function assertReleaseContents() {
  const forbidden = existsSync(join(sourceDir, 'LintWiki-Workspace'));
  if (forbidden) throw new Error('dist-portable 里残留 LintWiki-Workspace，请先清理再打包。');
}

async function listFiles(dir) {
  const result = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const absolute = join(dir, entry.name);
    if (entry.isDirectory()) {
      result.push(...(await listFiles(absolute)));
      continue;
    }
    if (entry.isFile()) result.push(absolute);
  }
  return result;
}

function compress(zipPath) {
  // 用 bsdtar（Windows 10+ 与 Linux/macOS 自带）：
  // - 按扩展名自动选 zip 格式；
  // - 路径分隔符为正斜杠（ZIP 规范）；
  // - 文件名写 UTF-8 标志位，解压不乱码。
  // 不用 PowerShell Compress-Archive：它写入反斜杠路径，
  // 非 Windows 工具（unzip、zipinfo）会报错或解不出目录结构。
  const cwd = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32') : undefined;
  const tar = process.platform === 'win32' ? join(cwd, 'tar.exe') : 'tar';
  execFileSync(tar, ['-a', '-c', '-f', zipPath, '-C', sourceDir, '.'], { stdio: 'inherit' });
}

async function main() {
  if (!existsSync(sourceDir)) throw new Error('缺少 dist-portable，请先运行 node tools/spike-package/build-portable.mjs');
  assertReleaseContents();

  const manifest = JSON.parse(await readFile(join(sourceDir, 'manifest.json'), 'utf8'));
  const zipName = `LintWiki-${manifest.app}-windows-x64.zip`;
  const zipPath = join(releaseDir, zipName);
  const checksumPath = join(releaseDir, `${zipName}.sha256`);

  await rm(releaseDir, { recursive: true, force: true });
  await mkdir(releaseDir, { recursive: true });

  compress(zipPath);

  const zip = await readFile(zipPath);
  const digest = createHash('sha256').update(zip).digest('hex');
  await (await import('node:fs/promises')).writeFile(checksumPath, `${digest}  ${zipName}\n`);

  const files = await listFiles(sourceDir);
  const totalBytes = (await Promise.all(files.map(async (file) => (await stat(file)).size))).reduce((a, b) => a + b, 0);

  console.log(`发布包：${zipPath}`);
  console.log(`  版本：${manifest.app} / node ${manifest.node}`);
  console.log(`  内容：${files.length} 个文件，原始 ${(totalBytes / 1024 / 1024).toFixed(1)} MB，压缩后 ${(zip.length / 1024 / 1024).toFixed(1)} MB`);
  for (const file of files.map((file) => relative(sourceDir, file).replaceAll('\\', '/')).sort()) {
    console.log(`    - ${file}`);
  }
  console.log(`  SHA256：${digest}`);
  console.log(`  校验文件：${checksumPath}`);
}

void main().catch((error) => {
  console.error('打包失败：', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
