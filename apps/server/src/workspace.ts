import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { configSchema, isWithinPath, parseConfig, type LintWikiConfig } from '@lintwiki/core';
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

function dirsOf(root: string, config: LintWikiConfig) {
  return { sourcesDir: resolve(root, config.sources), wikiDir: resolve(root, config.wiki) };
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
    ? parseConfig(JSON.parse(await readFile(configPath, 'utf8')) as unknown)
    : configSchema.parse(MEMORY_DEFAULT);

  const store = new SqliteStore({ filename: join(absolute, '.lintwiki', 'index.sqlite') });
  return {
    root: absolute,
    config,
    store,
    ...dirsOf(absolute, config),
    needsInit: !hasConfig,
    close: () => store.close(),
  };
}

/** 初始化后重载内存配置，避免要求用户重启进程。 */
export async function reloadWorkspace(workspace: Workspace): Promise<void> {
  const configPath = configPathOf(workspace.root);
  if (!existsSync(configPath)) return;
  const config = parseConfig(JSON.parse(await readFile(configPath, 'utf8')) as unknown);
  workspace.config = config;
  Object.assign(workspace, dirsOf(workspace.root, config));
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

  await mkdir(sourcesDir, { recursive: true });
  await mkdir(wikiDir, { recursive: true });
  await mkdir(join(workspace.root, '.lintwiki'), { recursive: true });
  await writeFile(configPathOf(workspace.root), `${JSON.stringify(config, null, 2)}\n`, 'utf8');

  await reloadWorkspace(workspace);
  return { ok: true, config };
}
