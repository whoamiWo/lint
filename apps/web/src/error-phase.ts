import { ApiError } from './api';

/** 界面上错误条需要的字段。 */
export interface FailureView {
  message: string;
  hint?: string;
  detail?: string;
}

const PLAN_STALE_HINT = '请重新预览变更后再应用。';
const DEFAULT_MESSAGE = '操作失败，请重试。';

/**
 * 错误细节里的路径可以直接贴给用户（例如「无法打开系统窗口」时的目录），
 * 界面不用猜，也不暴露其他内部字段。
 */
function detailPath(details: Record<string, unknown> | undefined): string | undefined {
  const path = details?.path;
  return typeof path === 'string' && path.length > 0 ? path : undefined;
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
    const detail = detailPath(error.details);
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
