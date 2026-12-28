import { ApiError } from './api';

/** 界面上错误条需要的字段。 */
export interface FailureView {
  message: string;
  hint?: string;
  detail?: string;
}

const PLAN_STALE_HINT = '请重新预览变更后再应用。';
const DEFAULT_MESSAGE = '操作失败，请重试。';

/** 区块结构错误码 → 人话。错误码本身对用户没有意义。 */
const BLOCK_ERROR_LABEL: Record<string, string> = {
  MISSING_KEY: '标记缺少 key',
  UNCLOSED: '缺少结束标记',
  DUPLICATE_KEY: '出现重复区块',
  KEY_MISMATCH: '结束标记与开始标记的 key 不一致',
  NESTED: '区块被嵌套',
  ORPHAN_END: '结束标记没有对应的开始标记',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** 把服务端给的 details 翻译成一句能直接定位的话。 */
function detailOf(details: Record<string, unknown> | undefined): string | undefined {
  if (!isRecord(details)) return undefined;

  // 打开系统窗口失败：给出可手动打开的路径。
  if (typeof details.path === 'string' && details.path.length > 0) {
    return typeof details.reason === 'string' && details.reason.length > 0
      ? `${details.reason}（${details.path}）`
      : details.path;
  }

  // 撤销/回退保护等原因：服务端把中文原因放在 details.reason，界面不应吞掉。
  if (typeof details.reason === 'string' && details.reason.length > 0) return details.reason;

  // 计划失效：告诉用户到底是哪几个文件变了，否则只能逐个翻。
  if (Array.isArray(details.files)) {
    const files = details.files.filter((item): item is string => typeof item === 'string' && item.length > 0);
    if (files.length > 0) return `有变化的文件：${files.join('、')}`;
  }

  // 区块标记损坏：哪个区块、哪一行、什么问题。
  if (typeof details.blockKey === 'string' && Array.isArray(details.errors)) {
    const parts: string[] = [];
    for (const item of details.errors) {
      if (!isRecord(item)) continue;
      const code = typeof item.code === 'string' ? item.code : '';
      const line = typeof item.line === 'number' ? item.line : undefined;
      const label = BLOCK_ERROR_LABEL[code] ?? (code.length > 0 ? code : '标记有误');
      parts.push(line === undefined ? label : `第 ${line} 行${label}`);
    }
    if (parts.length > 0) return `区块 ${details.blockKey}：${parts.join('；')}`;
  }

  return undefined;
}

/**
 * 把任意异常翻译成界面文案。
 *
 * fetch 失败（服务未启动、被意外关闭）在浏览器里是 TypeError，
 * 不是 ApiError；旧实现只处理 ApiError，这类错误被静默吞掉——
 * 界面只剩空列表，用户会以为数据丢了。
 */
export function describeFailure(error: unknown): FailureView {
  if (error instanceof ApiError) {
    const hint = error.code === 'PLAN_STALE' ? PLAN_STALE_HINT : error.hint;
    const detail = detailOf(error.details);
    return {
      message: error.message,
      ...(hint ? { hint } : {}),
      ...(detail ? { detail } : {}),
    };
  }
  if (error instanceof TypeError) {
    return {
      message: '无法连接本地服务，界面里的数据暂时不可用。',
      hint: '请确认 LintWiki 窗口仍在运行；若已关闭，请重新双击 LintWiki.cmd 启动。',
    };
  }
  return { message: DEFAULT_MESSAGE };
}
