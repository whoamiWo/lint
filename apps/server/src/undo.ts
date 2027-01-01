import { mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { sha256, LintWikiError } from '@lintwiki/core';
import { writeFileWithinRoot } from '@lintwiki/core/fs/atomic-write';
import { isRealPathWithin, isWithinPath } from '@lintwiki/core/fs/path-guard';
import type { RunSnapshot } from '@lintwiki/core/ports/store';
import type { Workspace } from './workspace.js';

interface UndoFileEntry {
  /** 相对 wiki 根目录的 POSIX 路径。 */
  path: string;
  /** 快照内的备份文件相对路径；上次应用前文件不存在时为 null（撤销时删除该新建页）。 */
  backup: string | null;
  /** 应用完成后该文件应有的内容哈希：用于检测「应用后用户又手改过」。 */
  afterHash: string | null;
}

export interface UndoSnapshotMeta {
  id: string;
  createdAt: string;
  files: UndoFileEntry[];
}

export interface UndoStatus {
  available: boolean;
  snapshotId: string | null;
  createdAt: string | null;
  files: string[];
}

function undoRoot(workspace: Workspace): string {
  return join(workspace.root, '.lintwiki', 'undo');
}

function wikiRoot(workspace: Workspace): string {
  return resolve(workspace.root, workspace.config.wiki);
}

/** 快照 id 与文件相对路径都必须是工作区内的安全路径。 */
function assertSnapshotId(id: string): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(id) || id.includes('..')) {
    throw new LintWikiError('CONFIG_INVALID', { details: { reason: '撤销记录标识不合法。' } });
  }
}

function pageTargetPath(workspace: Workspace, relativePath: string): string {
  const wikiDir = wikiRoot(workspace);
  const target = resolve(wikiDir, relativePath);
  if (relativePath.length === 0 || relativePath.includes('..') || !isWithinPath(wikiDir, target) || !isRealPathWithin(wikiDir, target)) {
    throw new LintWikiError('CONFIG_INVALID', { details: { reason: '撤销目标越出 Wiki 目录。', path: relativePath } });
  }
  return target;
}

async function readOrNull(path: string): Promise<string | null> {
  return readFile(path, 'utf8').catch((error: unknown) => {
    if (typeof error === 'object' && error !== null && (error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  });
}

/**
 * 在 applyPlan 真正写盘前调用：保存每页原文备份，并记录应用后预期哈希（nextPageText 的 sha256）。
 * 若 applyPlan 中途失败或没写入任何文件，调用方应丢弃本次快照。
 */
export async function captureUndoSnapshot(
  workspace: Workspace,
  targets: ReadonlyArray<{ path: string; afterText: string }>,
): Promise<string | null> {
  if (targets.length === 0) return null;
  const id = randomUUID();
  assertSnapshotId(id);
  const base = undoRoot(workspace);
  const dir = join(base, id);
  const files: UndoFileEntry[] = [];
  for (const item of targets) {
    const target = pageTargetPath(workspace, item.path);
    const before = await readOrNull(target);
    let backup: string | null = null;
    if (before !== null) {
      backup = `${item.path}.bak`;
      const backupAbs = join(dir, 'files', backup);
      if (!isRealPathWithin(base, backupAbs)) {
        throw new LintWikiError('IO_ERROR', { details: { reason: '撤销备份目录不安全。' } });
      }
      await mkdir(dirname(backupAbs), { recursive: true });
      await writeFileWithinRoot(base, backupAbs, before);
    }
    files.push({ path: item.path, backup, afterHash: sha256(item.afterText) });
  }
  const meta: UndoSnapshotMeta = { id, createdAt: new Date().toISOString(), files };
  await mkdir(dir, { recursive: true });
  await writeFileWithinRoot(base, join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
  // 不在此处清理旧快照：若 apply 随后失败，旧的可撤销点必须仍然可用。
  return id;
}

/** apply 确认写入完成后调用：清理其他旧快照并刷新快照时间。 */
export async function finalizeUndoSnapshot(workspace: Workspace, id: string | null): Promise<void> {
  if (id === null) return;
  assertSnapshotId(id);
  const base = undoRoot(workspace);
  const metaPath = join(base, id, 'meta.json');
  const raw = await readOrNull(metaPath);
  if (raw === null) return;
  await pruneOtherSnapshots(workspace, id);
  const meta = JSON.parse(raw) as UndoSnapshotMeta;
  meta.createdAt = new Date().toISOString();
  await writeFileWithinRoot(base, metaPath, JSON.stringify(meta, null, 2));
}

/** apply 失败或未实际写文件时清掉预建快照，避免留下一个会把未应用内容当基准的「假撤销」。 */
export async function discardUndoSnapshot(workspace: Workspace, id: string | null): Promise<void> {
  if (id === null) return;
  assertSnapshotId(id);
  await rm(join(undoRoot(workspace), id), { recursive: true, force: true }).catch(() => undefined);
}

async function listSnapshots(workspace: Workspace): Promise<UndoSnapshotMeta[]> {
  const base = undoRoot(workspace);
  const entries = await readdir(base, { withFileTypes: true }).catch(() => [] as import('node:fs').Dirent[]);
  const metas: UndoSnapshotMeta[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      assertSnapshotId(entry.name);
      const raw = await readFile(join(base, entry.name, 'meta.json'), 'utf8');
      const parsed = JSON.parse(raw) as UndoSnapshotMeta;
      if (Array.isArray(parsed.files) && typeof parsed.createdAt === 'string') {
        metas.push({ ...parsed, id: entry.name });
      }
    } catch {
      // 半写入或损坏的快照不可用于恢复，直接跳过。
    }
  }
  return metas.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

async function pruneOtherSnapshots(workspace: Workspace, keepId: string): Promise<void> {
  for (const meta of await listSnapshots(workspace)) {
    if (meta.id !== keepId) {
      await rm(join(undoRoot(workspace), meta.id), { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

export async function getUndoStatus(workspace: Workspace): Promise<UndoStatus> {
  const latest = (await listSnapshots(workspace))[0];
  if (!latest) return { available: false, snapshotId: null, createdAt: null, files: [] };
  return {
    available: true,
    snapshotId: latest.id,
    createdAt: latest.createdAt,
    files: latest.files.map((file) => file.path),
  };
}

/**
 * 撤销最近一次应用：只回退「应用后内容未再被手改」的页面。
 * 若任何一页与 afterHash 不一致，整体拒绝并抛出 PLAN_STALE（details.files 列出冲突页），绝不部分回退。
 */
export async function undoLastApply(workspace: Workspace): Promise<{ undoneFiles: string[] }> {
  const latest = (await listSnapshots(workspace))[0];
  if (!latest) {
    throw new LintWikiError('CONFIG_INVALID', {
      details: { reason: '当前没有可撤销的应用记录。撤销只支持回退最近一次成功应用，且不支持跨多次连续回退。' },
    });
  }
  const base = undoRoot(workspace);
  const dir = join(base, latest.id);
  const wikiDir = wikiRoot(workspace);

  const conflicts: string[] = [];
  for (const item of latest.files) {
    const target = pageTargetPath(workspace, item.path);
    const current = await readOrNull(target);
    if (current === null || item.afterHash === null || sha256(current) !== item.afterHash) {
      conflicts.push(item.path);
    }
  }
  if (conflicts.length > 0) {
    throw new LintWikiError('PLAN_STALE', {
      details: { files: conflicts, reason: '这些页面在上次应用后又被修改过（或已被删除），为避免覆盖你的改动，本次未撤销。' },
    });
  }

  // 先读齐全部备份内容再写盘，避免边读边写中途才发现备份缺失。
  const restores: Array<{ target: string; content: string | null; path: string }> = [];
  for (const item of latest.files) {
    const target = pageTargetPath(workspace, item.path);
    if (item.backup === null) {
      restores.push({ target, content: null, path: item.path });
    } else {
      const backupAbs = join(dir, 'files', item.backup);
      if (!isWithinPath(base, backupAbs) || !isRealPathWithin(base, backupAbs)) {
        throw new LintWikiError('IO_ERROR', { details: { reason: '撤销备份路径不安全。' } });
      }
      const backupContent = await readOrNull(backupAbs);
      if (backupContent === null) {
        throw new LintWikiError('IO_ERROR', { details: { reason: '撤销备份文件缺失，未执行任何回退。' } });
      }
      restores.push({ target, content: backupContent, path: item.path });
    }
  }

  const undoneFiles: string[] = [];
  for (const item of restores) {
    if (item.content === null) {
      await rm(item.target, { force: true });
    } else {
      await writeFileWithinRoot(wikiDir, item.target, item.content);
    }
    undoneFiles.push(item.path);
  }

  const { repairIndex } = await import('@lintwiki/core/recovery/repair-index');
  const { runLintSuite } = await import('@lintwiki/core/lint/run-suite');
  await repairIndex({ config: workspace.config, store: workspace.store, baseDir: workspace.root });
  await runLintSuite({ config: workspace.config, store: workspace.store, baseDir: workspace.root });

  const now = new Date().toISOString();
  const run: RunSnapshot = {
    id: randomUUID(),
    mode: 'apply',
    startedAt: now,
    finishedAt: now,
    status: 'success',
    summary: { kind: 'undo', undoneFiles: undoneFiles.length, files: undoneFiles },
  };
  await workspace.store.startRun(run);
  await workspace.store.finishRun(run.id, 'success', run.summary);

  // 消费快照：回退后再撤销（把撤销本身再撤销）不在本期范围内。
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  return { undoneFiles };
}
