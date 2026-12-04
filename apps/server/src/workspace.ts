import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { configSchema, isRealPathWithin, isWithinPath, LintWikiError, parseConfig, type LintWikiConfig } from '@lintwiki/core';
import { SqliteStore } from '@lintwiki/storage';

export interface Workspace {
  root: string;
  config: LintWikiConfig;
  store: SqliteStore;
  sourcesDir: string;
  wikiDir: string;
  /** 尚未写盘的真实配置；为 true 时只允许初始化相关 API。 */
  needsInit: boolean;
  close: () => Promise<void>;
}

const MEMORY_DEFAULT = { sources: 'sources', wiki: 'wiki' };

function configPathOf(root: string): string {
  return join(root, '.lintwiki', 'config.json');
}

async function readConfigFile(path: string): Promise<LintWikiConfig> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    throw new LintWikiError('CONFIG_INVALID', { detailMessage: '无法读取工作区配置，请检查文件权限。', cause: error });
  }
  try {
    return parseConfig(JSON.parse(raw) as unknown);
  } catch (error) {
    // 配置是用户可编辑文件：截断/手误必须可读地落到 CONFIG_INVALID，
    // 不能泄漏 SyntaxError 让整个 Web/CLI 只显示 UNKNOWN 或退出 2。
    throw new LintWikiError('CONFIG_INVALID', { detailMessage: '配置文件不是合法的 JSON，请修正或恢复 .lintwiki/config.json。', cause: error });
  }}

function dirsOf(root: string, config: LintWikiConfig) {
  const dirs = { sourcesDir: resolve(root, config.sources), wikiDir: resolve(root, config.wiki) };
  for (const [label, target] of [['来源目录', dirs.sourcesDir], ['Wiki 目录', dirs.wikiDir]] as const) {
    if (resolve(target) === resolve(root) || !isWithinPath(root, target)) {
      throw new LintWikiError('CONFIG_INVALID', {
        detailMessage: `${label}必须位于工作区内，请修正 .lintwiki/config.json。`,
        details: { field: label === '来源目录' ? 'sources' : 'wiki', path: target },
      });
    }
  }
  return dirs;
}

async function assertRealDirectoriesWithin(root: string, dirs: ReturnType<typeof dirsOf>): Promise<void> {
  for (const [label, target] of [['来源目录', dirs.sourcesDir], ['Wiki 目录', dirs.wikiDir]] as const) {
    if (!isRealPathWithin(root, target)) {
      throw new LintWikiError('CONFIG_INVALID', {
        detailMessage: `${label}不能通过符号链接指向工作区外，请修正目录或配置。`,
        details: { field: label === '来源目录' ? 'sources' : 'wiki', path: target },
      });
    }
  }
}

/**
 * 检查路径要么不存在、要么是目录。
 *
 * 把 `.lintwiki` 或 `sources`/`wiki` 误建成文件是很常见的误操作，
 * 而原始错误是 `EEXIST: file already exists, mkdir '...'`：
 * 双击启动的普通用户看不懂，也不知道该删哪个文件。
 */
async function assertDirectoryOrAbsent(target: string, label: string): Promise<void> {
  try {
    const info = await stat(target);
    if (!info.isDirectory()) {
      throw new LintWikiError('CONFIG_INVALID', {
        detailMessage: `${label} 路径被一个同名文件占用了：${target}。请把那个文件改名或删除，再重新启动。`,
      });
    }
  } catch (error) {
    if (error instanceof LintWikiError) throw error;
    if (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT') return;
    throw error;
  }
}

/**
 * 缺少 config 时不失败：用内存默认配置启动，标记 needsInit。
 * 除初始化相关接口外，其他 API 应拒绝执行。
 */
export async function openWorkspace(root: string): Promise<Workspace> {
  const absolute = resolve(root);
  const configPath = configPathOf(absolute);
  const hasConfig = existsSync(configPath);

  const config = hasConfig
    ? await readConfigFile(configPath)
    : configSchema.parse(MEMORY_DEFAULT);

  // 先做结构自检，把“同名文件占位”这类误操作变成可读提示，而不是 EEXIST。
  await assertDirectoryOrAbsent(join(absolute, '.lintwiki'), '配置目录 .lintwiki');
  const dirs = dirsOf(absolute, config);
  await assertDirectoryOrAbsent(dirs.sourcesDir, '来源目录');
  await assertDirectoryOrAbsent(dirs.wikiDir, 'Wiki 目录');
  await assertRealDirectoriesWithin(absolute, dirs);

  const store = new SqliteStore({ filename: join(absolute, '.lintwiki', 'index.sqlite') });
  return {
    root: absolute,
    config,
    store,
    ...dirs,
    needsInit: !hasConfig,
    close: () => store.close(),
  };
}

/** 初始化后重载内存配置，避免要求用户重启进程。 */
export async function reloadWorkspace(workspace: Workspace): Promise<void> {
  const configPath = configPathOf(workspace.root);
  if (!existsSync(configPath)) return;
  const config = await readConfigFile(configPath);
  const dirs = dirsOf(workspace.root, config);
  await assertDirectoryOrAbsent(dirs.sourcesDir, '来源目录');
  await assertDirectoryOrAbsent(dirs.wikiDir, 'Wiki 目录');
  await assertRealDirectoriesWithin(workspace.root, dirs);
  workspace.config = config;
  Object.assign(workspace, dirs);
  workspace.needsInit = false;
}

/**
 * 校准「是否需要初始化」。
 *
 * needsInit 在 openWorkspace 时就固化了。用户双击两次 LintWiki.cmd 很常见，
 * 后启动的实例在 config.json 出现之前就已经把 needsInit 定死为 true；
 * 不校准的话它会永远停在向导页，而在向导里提交又报「工作区已经初始化过」——
 * 用户被困在一个自相矛盾的死循环里。
 *
 * 只做单向校准（true -> false）：反向（运行中配置被删除）不做自动回退，
 * 避免用户临时挪动文件时整个界面突然拒绝服务。
 */
export async function refreshWorkspaceState(workspace: Workspace): Promise<void> {
  if (!workspace.needsInit) return;
  if (!existsSync(configPathOf(workspace.root))) return;
  try {
    await reloadWorkspace(workspace);
  } catch {
    // 另一个进程可能正在写 config.json（读到半个文件）：保持原状态，下次请求再试。
  }
}

export interface InitOptions {
  sources: string;
  wiki: string;
  pageMapping?: { strategy: 'frontmatter' | 'directory' | 'explicit' };
}

export type InitResult = { ok: true; config: LintWikiConfig } | { ok: false; reason: string };

const INVALID_NAME = /(^[A-Za-z]:)|(^\/)|(^\\\\)|(\.\.)/;

function validDirName(value: string): boolean {
  if (value.trim().length === 0) return false;
  if (INVALID_NAME.test(value)) return false;
  if (value.startsWith('.')) return false;
  return !value.includes('\u0000');
}

/**
 * 只创建必需的最小结构：sources/、wiki/、.lintwiki/config.json。
 * 已存在 config 时拒绝，避免覆盖用户已有设置。
 */
export async function initializeWorkspace(workspace: Workspace, options: InitOptions): Promise<InitResult> {
  if (existsSync(configPathOf(workspace.root))) return { ok: false, reason: '工作区已经初始化过。' };
  if (!validDirName(options.sources) || !validDirName(options.wiki)) {
    return { ok: false, reason: '目录名必须是工作区内的相对名称。' };
  }
  if (options.sources === options.wiki) {
    return { ok: false, reason: '来源目录和 Wiki 目录不能相同。' };
  }

  const sourcesDir = resolve(workspace.root, options.sources);
  const wikiDir = resolve(workspace.root, options.wiki);
  if (!isWithinPath(workspace.root, sourcesDir) || !isWithinPath(workspace.root, wikiDir)) {
    return { ok: false, reason: '目录必须位于工作区内。' };
  }

  let config: LintWikiConfig;
  try {
    config = parseConfig({
      sources: options.sources,
      wiki: options.wiki,
      ...(options.pageMapping ? { pageMapping: { ...options.pageMapping, frontmatterKey: 'wiki_page', explicit: {} } } : {}),
    });
  } catch {
    return { ok: false, reason: '配置校验失败，请检查目录名。' };
  }

  try {
    await mkdir(sourcesDir, { recursive: true });
    await mkdir(wikiDir, { recursive: true });
    await mkdir(join(workspace.root, '.lintwiki'), { recursive: true });
    await writeFile(configPathOf(workspace.root), `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  } catch (error) {
    // 同名文件/权限不足等 fs 错误不能让接口直接 500，要能落到用户可读的 400。
    const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
    return {
      ok: false,
      reason:
        code === 'EEXIST' || code === 'ENOTDIR'
          ? '目录名与已有文件冲突，请换一个目录名或先手动处理。'
          : '无法创建工作区目录，请检查路径与权限。',
    };
  }

  await reloadWorkspace(workspace);
  return { ok: true, config };
}
