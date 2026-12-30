/**
 * 绿色包「干净环境」验证。
 *
 * 目标：证明发布目录不依赖仓库 node_modules、不依赖系统 PATH 里的 Node/pnpm，
 * 且运行不会把产物写回仓库。
 *
 * 做法：
 * 1. 把 dist-portable 复制到系统临时目录（不含任何工作区）；
 * 2. 用绝对路径调用包内 node.exe，PATH 只保留 Windows 系统目录；
 * 3. 跑一遍真实用户路径：--version → serve --self-check → preview → apply → search → issues；
 * 4. 检查 bundle 里不含仓库绝对路径；
 * 5. 删掉 index.sqlite 后按恢复手册重建，确认搜索仍可用。
 *
 * 平台：Windows x64（P0 目标）。
 */
import { spawn, spawnSync } from 'node:child_process';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const sourceDir = join(root, 'dist-portable');

/** 只留系统目录：不暴露任何 node/npm/pnpm 安装位置。 */
function cleanEnv() {
  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows';
  const path = `${systemRoot}\\System32`;
  const env = { ...process.env, PATH: path, Path: path };
  delete env.NODE_OPTIONS;
  delete env.npm_config_prefix;
  return env;
}

function run(dir, args) {
  const result = spawnSync(join(dir, 'node.exe'), [join(dir, 'lintwiki.mjs'), ...args], {
    encoding: 'utf8',
    env: cleanEnv(),
  });
  return { code: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

function expectOk(result, label) {
  if (result.code !== 0) {
    throw new Error(`${label} 失败（退出码 ${result.code}）：\n${result.stdout}\n${result.stderr}`);
  }
  return result.stdout;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/**
 * 直接对打包后的 server 发请求，验证年货箱本身（而不是源码）的边界：
 * 1. 编码的 .. 不能读出 wiki 目录；
 * 2. 无口令访问数据接口返回 401。
 */
async function checkServedBundle(appDir, workspace) {
  const child = spawn(join(appDir, 'node.exe'), [
    join(appDir, 'lintwiki.mjs'),
    'serve',
    '--root', workspace,
    '--port', String(7400 + Math.floor(Math.random() * 200)),
    '--no-open',
    '--web-root', join(appDir, 'web'),
  ], { env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'] });

  let buffer = '';
  const ready = new Promise((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error(`等待服务启动超时：\n${buffer}`)), 20000);
    child.stdout.on('data', (chunk) => {
      buffer += String(chunk);
      const match = /(http:\/\/127\.0\.0\.1:\d+\/\?token=[0-9a-f]+)/.exec(buffer);
      if (match) {
        clearTimeout(timer);
        resolveReady(match[1]);
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      rejectReady(new Error(`服务提前退出（${code}）：\n${buffer}`));
    });
  });

  try {
    const url = await ready;
    const token = new URL(url).searchParams.get('token');

    const unauthorized = await fetch(`${url.split('/?')[0]}/api/status`);
    assert(unauthorized.status === 401, `无口令访问 /api/status 返回 ${unauthorized.status}，预期 401`);

    // 单文件 SPA：GET / 必须返回挂载点，否则部署到 web/ 为空/损坏时白屏却验证通过（假绿）。
    const shell = await fetch(url);
    assert(shell.status === 200, `GET / 返回 ${shell.status}，预期 200`);
    assert((shell.headers.get('content-type') ?? '').includes('text/html'), 'GET / 不是 HTML');
    assert((await shell.text()).includes('id="root"'), 'GET / 缺少 React 挂载点（id="root"）');

    const traversal = await fetch(`${url.split('/?')[0]}/api/pages/..%2Fsources%2Fsecret`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert(traversal.status === 404, `路径穿越返回 ${traversal.status}，预期 404`);
    const body = await traversal.text();
    assert(!body.includes('不应返回'), '路径穿越读到了 wiki 之外的内容');

    // 顺带在打包产物上验证新增功能闭环：示例 → HTTP 预览/应用 → 页面列表 → 链接图谱 → 搜索增强。
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const base = url.split('/?')[0];
    const post = async (path, payload = {}) => {
      const res = await fetch(`${base}${path}`, { method: 'POST', headers, body: JSON.stringify(payload) });
      const text = await res.text();
      assert(res.status === 200, `POST ${path} 返回 ${res.status}：${text}`);
      return JSON.parse(text);
    };
    const sample1 = await post('/api/sample');
    assert(Array.isArray(sample1.created) && sample1.created.length >= 1, `示例写入数异常：${JSON.stringify(sample1)}`);
    const sample2 = await post('/api/sample');
    assert(Array.isArray(sample2.created) && sample2.created.length === 0 && sample2.skipped.length === sample1.created.length, '重复载入示例不幂等');
    await post('/api/scan');
    const preview = await post('/api/preview');
    assert(preview.planId, 'HTTP preview 未返回 planId');
    await post(`/api/plans/${encodeURIComponent(preview.planId)}/apply`, { confirm: true });

    const pagesRes = await fetch(`${base}/api/pages`, { headers });
    const pagesBody = await pagesRes.json();
    assert(pagesRes.status === 200 && Array.isArray(pagesBody.pages) && pagesBody.pages.length > 0, '打包产物页面列表为空');

    const graphRes = await fetch(`${base}/api/graph`, { headers });
    const graph = await graphRes.json();
    assert(graphRes.status === 200 && Array.isArray(graph.nodes) && graph.nodes.length > 0, '打包产物 /api/graph 无节点');

    const searchRes = await fetch(`${base}/api/search?q=${encodeURIComponent('缓存')}`, { headers });
    const searchBody = await searchRes.json();
    assert(searchRes.status === 200 && Array.isArray(searchBody.hits), '打包产物 /api/search 响应格式异常');

    // 顺带验证来源片段、静态导出与只读 Obsidian 导入在真实绿色包里走通（不引额外包依赖）。
    const snippetRes = await fetch(`${base}/api/source-snippet?path=${encodeURIComponent('cache.md')}&line=4`, { headers });
    const snippetBody = await snippetRes.json();
    assert(
      snippetRes.status === 200 && snippetBody.lines?.some((line) => line.current && line.text.includes('Redis')),
      `来源片段接口异常：${snippetRes.status} ${JSON.stringify(snippetBody)}`,
    );

    const obsidian = await post('/api/import/obsidian', {
      files: [{ relativePath: '子目录/obsidian验证.md', vaultName: 'MyVault', content: '---\ntags:\n  - 导入标签\n---\n\n# 验证标题\n\n来自 [[缓存]]\n' }],
    });
    assert(
      obsidian.results?.[0]?.ok && obsidian.results[0].outputPath?.startsWith('imported/obsidian/'),
      `Obsidian 导入接口异常：${JSON.stringify(obsidian)}`,
    );
    const importedRaw = await readFile(join(workspace, 'sources', ...obsidian.results[0].outputPath.split('/')), 'utf8');
    assert(importedRaw.includes('#导入标签') && !importedRaw.includes('tags:'), 'Obsidian 导入未正确剥离 frontmatter / 转换标签');

    const exported = await post('/api/export/static');
    assert(exported.ok && exported.pageCount >= 1, `静态导出接口异常：${JSON.stringify(exported)}`);
    assert(existsSync(join(workspace, 'export', 'index.html')), '静态导出后缺少 export/index.html');

    return ['编码 .. 穿越被拒 + 新接口（示例/预览/应用/图谱/搜索/片段/Obsidian/导出）', '通过'];
  } finally {
    child.kill();
  }
}

/**
 * 真实双击入口：LintWiki.cmd 自动建有 LintWiki-Workspace 目录并在包内启动服务。
 * 只跑 lintwiki.mjs 无法发现 cmd 里的引号/工作目录问题（那才是用户真正点的那一下）。
 */
async function checkRealEntry(appDir) {
  const cmdPath = join(appDir, 'LintWiki.cmd');
  assert(existsSync(cmdPath), '缺少 LintWiki.cmd 入口。');
  if (process.platform !== 'win32') return ['LintWiki.cmd 双击入口', '跳过（非 Windows）'];

  const child = spawn('cmd.exe', ['/d', '/c', cmdPath, '--no-open', '--port', String(7400 + Math.floor(Math.random() * 200))], { cwd: appDir, env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
  let buffer = '';
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += String(chunk);
  });

  try {
    const url = await new Promise((resolveReady, rejectReady) => {
      const timer = setTimeout(() => rejectReady(new Error(`LintWiki.cmd 启动超时：\n${buffer}\n${stderr}`)), 30000);
      child.stdout.on('data', (chunk) => {
        buffer += String(chunk);
        const match = /(http:\/\/127\.0\.0\.1:\d+\/\?token=[0-9a-f]+)/.exec(buffer);
        if (match) {
          clearTimeout(timer);
          resolveReady(match[1]);
        }
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        rejectReady(new Error(`LintWiki.cmd 提前退出（${code}）：\n${buffer}\n${stderr}`));
      });
    });

    const shell = await fetch(url);
    assert(shell.status === 200, `LintWiki.cmd 启动后 GET / 返回 ${shell.status}`);
    assert((await shell.text()).includes('id="root"'), 'LintWiki.cmd 启动后 GET / 缺少挂载点');
    assert(existsSync(join(appDir, 'LintWiki-Workspace')), 'LintWiki.cmd 未创建 LintWiki-Workspace 工作区');
    return ['LintWiki.cmd 双击入口', '已启动并返回界面'];
  } finally {
    if (process.platform === 'win32' && child.pid !== undefined) {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    }
    child.kill();
  }
}

async function main() {
  assert(existsSync(join(sourceDir, 'lintwiki.mjs')), '缺少 dist-portable/lintwiki.mjs，请先运行打包脚本。');
  assert(existsSync(join(sourceDir, 'node.exe')), '缺少 dist-portable/node.exe。');

  // 工作目录故意使用中文与空格：Windows 用户把绿色包放在「我的 工具」这类目录很常见，
  // 路径含空格时最容易暴露引号/拼传问题（cmd、PowerShell、Node 各自不同）。
  const work = join(tmpdir(), `lintwiki-verify-中文 空格-${process.pid}-${Date.now()}`);
  const appDir = join(work, 'app');
  const workspace = join(work, 'wiki-work');
  const report = [];

  try {
    await mkdir(appDir, { recursive: true });
    // 只复制发布内容：不带工作区残留。
    for (const entry of await readdir(sourceDir)) {
      if (entry === 'LintWiki-Workspace') continue;
      await cp(join(sourceDir, entry), join(appDir, entry), { recursive: true });
    }
    assert(!existsSync(join(appDir, 'LintWiki-Workspace')), '复制后仍存在工作区目录');

    const bundle = await readFile(join(appDir, 'lintwiki.mjs'), 'utf8');
    for (const needle of [root, root.replaceAll('\\', '/')]) {
      assert(!bundle.includes(needle), `bundle 泄漏仓库绝对路径：${needle}`);
    }
    report.push(['bundle 无仓库路径', '通过']);
    report.push(await checkRealEntry(appDir));

    const version = expectOk(run(appDir, ['--version']), '--version').trim();
    report.push(['--version（无系统 Node）', version]);

    await mkdir(join(workspace, '.lintwiki'), { recursive: true });
    await mkdir(join(workspace, 'sources'), { recursive: true });
    await mkdir(join(workspace, 'wiki'), { recursive: true });
    await writeFile(
      join(workspace, '.lintwiki', 'config.json'),
      JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }),
    );
    await writeFile(join(workspace, 'sources', 'cache.md'), '# 缓存策略\n\n## 要点\n- Redis 缓存十分钟过期。\n');

    const selfCheck = expectOk(
      run(appDir, ['serve', '--self-check', '--root', workspace, '--web-root', join(appDir, 'web')]),
      'serve --self-check',
    );
    assert(selfCheck.includes('自检通过'), `serve --self-check 输出不含「自检通过」：\n${selfCheck}`);
    assert(selfCheck.includes('Web 资源：正常'), `serve --self-check 未确认 Web 资源：\n${selfCheck}`);
    report.push(['serve --self-check', '通过']);

    const missingWeb = run(appDir, [
      'serve',
      '--self-check',
      '--root', workspace,
      '--web-root', join(workspace, 'no-such-web'),
    ]);
    assert(
      missingWeb.code !== 0 && missingWeb.stdout.includes('Web 资源：未找到'),
      `Web 资源缺失时自检未失败：code=${missingWeb.code}\n${missingWeb.stdout}${missingWeb.stderr}`,
    );
    report.push(['Web 资源缺失时自检拒绝启动', '通过']);

    const plan = JSON.parse(expectOk(run(appDir, ['preview', '--json', '--root', workspace]), 'preview'));
    assert(plan.pages.length === 1, `preview 页面数 ${plan.pages.length}，预期 1`);
    report.push(['preview', `${plan.pages[0].pageKey} / ${plan.estimate.estimatedTokens} tokens`]);

    const applyResult = run(appDir, ['apply', '--root', workspace]);
    // apply 在有 Error 级问题时退出码为 1，这里只要页面真的写出来了就继续。
    const pagePath = join(workspace, 'wiki', `${plan.pages[0].pageKey}.md`);
    assert(existsSync(pagePath), `apply 后未生成页面：${pagePath}\n${applyResult.stdout}${applyResult.stderr}`);
    assert(applyResult.code === 0, `apply 退出码 ${applyResult.code}：\n${applyResult.stdout}`);
    report.push(['apply', '已生成页面']);

    const search = JSON.parse(expectOk(run(appDir, ['search', '缓存', '--json', '--root', workspace]), 'search'));
    assert(search.hits.length > 0, '搜索「缓存」无结果');
    report.push(['search 中文', `${search.hits.length} 条`]);

    const issues = JSON.parse(expectOk(run(appDir, ['issues', '--json', '--root', workspace]), 'issues'));
    report.push(['issues', `${issues.length} 条`]);

    const again = JSON.parse(expectOk(run(appDir, ['preview', '--json', '--root', workspace]), '二次 preview'));
    // `[].every()` 恒为真：不能仅凭第二次空计划就算「幂等」。上面已断言第一次 preview
    // 产出 1 个页面，这里允许第二次为空（全幂等），或全部 noop。
    const blockActions = again.pages.flatMap((page) => page.blocks.map((block) => block.action));
    assert(blockActions.every((action) => action === 'noop'), `二次 preview 非幂等：${blockActions.join(', ')}`);
    report.push(['二次 preview 幂等', '通过']);

    // 按 recovery.md：删除索引后重新 preview + apply 即可重建。
    await rm(join(workspace, '.lintwiki', 'index.sqlite'), { force: true });
    expectOk(run(appDir, ['preview', '--json', '--root', workspace]), '删库后 preview');
    expectOk(run(appDir, ['apply', '--root', workspace]), '删库后 apply');
    const rebuilt = JSON.parse(expectOk(run(appDir, ['search', '缓存', '--json', '--root', workspace]), '删库后 search'));
    assert(rebuilt.hits.length > 0, '删库重建后搜索无结果');
    report.push(['删索引后重建', '通过']);

    await writeFile(join(workspace, 'sources', 'secret.md'), '# 不应返回\n');
    report.push(await checkServedBundle(appDir, workspace));

    console.log('\n绿色包干净环境验证：');
    for (const [name, value] of report) console.log(`  ${name}: ${value}`);
    console.log('\n全部通过。');
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined);
  }
}

void main().catch((error) => {
  console.error('验证失败：', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
