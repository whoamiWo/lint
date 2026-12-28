import { join, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { scanMarkdown } from '@lintwiki/core';
import { isWithinPath, LintWikiError } from '@lintwiki/core';
import { writeFileWithinRoot } from '@lintwiki/core/fs/atomic-write';
import type { Workspace } from './workspace.js';

export interface SampleSource {
  path: string;
  content: string;
}

export interface SampleResult {
  ok: true;
  created: string[];
  skipped: string[];
}

/** 首次载入用的示例文件：文件名彼此独立（directory 策略一文件一页），方便用户直接在文件夹里删改。 */
export function buildSampleSources(): SampleSource[] {
  return [
    {
      path: '缓存策略.md',
      content: [
        '# 缓存策略',
        '',
        '## 过期时间',
        '- 接口响应缓存默认保留 60 秒',
        '- 登录态令牌缓存保留 24 小时',
        '',
        '## 备注',
        '- 详细见 [[发布流程]]',
        '- 故障手册见 [[应急预案]]（这篇还没写）',
        '',
      ].join('\n'),
    },
    {
      path: '发布流程.md',
      content: [
        '# 发布流程',
        '',
        '## 步骤',
        '- 合并到主分支后自动跑回归测试',
        '- 灰度先放量 10% 观察半小时',
        '- 全量发布后清理旧版本安装包',
        '',
      ].join('\n'),
    },
    {
      path: '账号注销.md',
      content: [
        '# 账号注销',
        '',
        '## 时效',
        '- 注销申请提交后 7 天冷静期，期间登录可撤回',
        '',
      ].join('\n'),
    },
  ];
}

/**
 * 把示例 Markdown 写进工作区的 sources 目录。
 *
 * 安全约束：
 * - 目标必须位于 sourcesDir 内（writeFileWithinRoot 做词法与 realpath 双重检查）；
 * - 绝不覆盖用户已有的同名文件（已存在即跳过）；
 * - 若来源目录此前没有文件（首次初始化后的常见情形），写完后做一次 scan 建立索引，
 *   不写任何 Wiki 文件——是否生成页面仍由用户点「预览变更 → 应用变更」决定。
 */
export async function installSampleSources(workspace: Workspace): Promise<SampleResult> {
  const samples = buildSampleSources();
  const sourcesRoot = resolve(workspace.sourcesDir);
  if (!isWithinPath(workspace.root, sourcesRoot)) {
    throw new LintWikiError('CONFIG_INVALID', { detailMessage: '来源目录越出工作区。' });
  }
  const current = await stat(sourcesRoot).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return undefined;
    throw error;
  });
  if (current && !current.isDirectory()) {
    throw new LintWikiError('CONFIG_INVALID', { detailMessage: '来源目录路径被同名文件占用，请先移走该文件。' });
  }

  const existingFiles = await scanMarkdown(sourcesRoot, { ignore: workspace.config.ignore });
  const created: string[] = [];
  const skipped: string[] = [];
  for (const sample of samples) {
    const target = join(sourcesRoot, sample.path);
    // 已存在的同名文件一律不动；写入前经 writeFileWithinRoot 做路径与 realpath 校验。
    if (existsSync(target)) {
      skipped.push(sample.path);
      continue;
    }
    await mkdir(sourcesRoot, { recursive: true });
    await writeFileWithinRoot(sourcesRoot, target, sample.content);
    created.push(sample.path);
  }

  // 首次空目录：建立新文件的来源索引，让预览能识别它们（preview 同时按 contentHash 判定未生成页面）。
  if (existingFiles.length === 0 && created.length > 0) {
    const { applySlice } = await import('@lintwiki/core/slice/apply');
    await applySlice({ config: workspace.config, store: workspace.store, mode: 'scan', baseDir: workspace.root });
  }

  return { ok: true, created, skipped };
}
