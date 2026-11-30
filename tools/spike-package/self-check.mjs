/**
 * 绿色包自检：不依赖仓库 node_modules，只用包内 node.exe 与 bundle。
 * 检查：版本、工作区初始化、SQLite 读写、Web 资源、preview。
 *
 * 工作区建在系统临时目录：发布包里不应残留 index.sqlite 之类的运行产物。
 */
import { execFileSync } from 'node:child_process';
import { mkdir, rm, writeFile, readdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function run(dir, args) {
  return execFileSync(join(dir, 'node.exe'), [join(dir, 'lintwiki.mjs'), ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export default async function selfCheck(dir) {
  const workspace = join(tmpdir(), `lintwiki-selfcheck-${process.pid}-${Date.now()}`);
  await rm(workspace, { recursive: true, force: true });
  await mkdir(join(workspace, '.lintwiki'), { recursive: true });
  await mkdir(join(workspace, 'sources'), { recursive: true });
  await mkdir(join(workspace, 'wiki'), { recursive: true });
  await writeFile(
    join(workspace, '.lintwiki', 'config.json'),
    JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }),
  );
  await writeFile(join(workspace, 'sources', 'welcome.md'), '# 欢迎\n\n## 要点\n- 这是一条示例要点。\n');

  try {
    const results = [];
    results.push(['--version', run(dir, ['--version']).trim()]);

    const selfCheckOut = run(dir, ['serve', '--self-check', '--root', workspace]);
    if (!selfCheckOut.includes('自检通过')) throw new Error(`自检未通过：\n${selfCheckOut}`);
    results.push(['--self-check', '通过']);

    const planJson = JSON.parse(run(dir, ['preview', '--json', '--root', workspace]));
    if (planJson.pages.length !== 1) throw new Error('预览未产生预期页面');
    results.push(['preview', `1 个页面 / ${planJson.estimate.estimatedTokens} tokens`]);

    const webIndex = join(dir, 'web', 'index.html');
    results.push(['web 资源', existsSync(webIndex) ? '存在' : '缺失']);

    const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
    const runningVersion = run(dir, ['--version']).trim();
    if (manifest.app !== runningVersion) {
      throw new Error(`manifest 版本 ${manifest.app} 与运行版本 ${runningVersion} 不一致`);
    }
    if (manifest.node !== process.version) {
      throw new Error(`manifest Node 版本 ${manifest.node} 与当前 ${process.version} 不一致`);
    }
    results.push(['manifest', `${manifest.app} / ${manifest.node}`]);

    const stray = (await readdir(dir)).filter((name) => name === 'LintWiki-Workspace');
    if (stray.length > 0) throw new Error('发布包里残留 LintWiki-Workspace/，请用临时目录自检');
    results.push(['产物文件', (await readdir(dir)).length.toString()]);

    console.log('\n绿色包自检结果：');
    for (const [name, value] of results) console.log(`  ${name}: ${value}`);
    console.log(`\n产物目录：${dir}`);
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined);
  }
}
