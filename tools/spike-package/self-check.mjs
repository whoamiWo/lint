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

/**
 * 期望失败的命令：返回输出，意外成功就直接报错。
 * 非零退出时 execFileSync 把输出放在 error.stdout / error.stderr 里。
 */
function runFailing(dir, args) {
  try {
    run(dir, args);
  } catch (error) {
    return `${error.stdout ?? ''}${error.stderr ?? ''}`;
  }
  throw new Error(`期望失败但命令成功了：${args.join(' ')}`);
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

    const selfCheckOut = run(dir, ['serve', '--self-check', '--root', workspace, '--web-root', join(dir, 'web')]);
    if (!selfCheckOut.includes('自检通过')) throw new Error(`自检未通过：\n${selfCheckOut}`);
    if (!selfCheckOut.includes('Web 资源：正常')) throw new Error(`自检未确认 Web 资源完整：\n${selfCheckOut}`);
    results.push(['--self-check', '通过（含 Web 资源完整性）']);

    const planJson = JSON.parse(run(dir, ['preview', '--json', '--root', workspace]));
    if (planJson.pages.length !== 1) throw new Error('预览未产生预期页面');
    results.push(['preview', `1 个页面 / ${planJson.estimate.estimatedTokens} tokens`]);

    // 配置诊断：字段写错要说字段，JSON 写坏要说 JSON。
    // 两者曾共用一句「不是合法的 JSON」，用户会删掉整份配置重来。
    const configPath = join(workspace, '.lintwiki', 'config.json');
    const validConfig = JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });
    await writeFile(configPath, JSON.stringify({ sources: 'sources', wiki: 'wiki', providers: { default: 'openai' } }));
    const schemaOut = runFailing(dir, ['preview', '--root', workspace]);
    if (!schemaOut.includes('providers.model')) {
      throw new Error(`字段写错时没说是哪个字段：\n${schemaOut}`);
    }
    if (schemaOut.includes('不是合法的 JSON')) {
      throw new Error(`字段写错却被报成 JSON 不合法：\n${schemaOut}`);
    }
    await writeFile(configPath, '{"sources":"sources",');
    const syntaxOut = runFailing(dir, ['preview', '--root', workspace]);
    if (!syntaxOut.includes('不是合法的 JSON') || !/第 \d+ 行/.test(syntaxOut)) {
      throw new Error(`JSON 写坏时没说清位置：\n${syntaxOut}`);
    }
    await writeFile(configPath, validConfig);
    results.push(['配置诊断', '字段错与语法错分开']);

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
