/**
 * 错误码是 CLI、API、UI 的单一契约来源。
 * 任何面向用户的失败都必须落在一个已定义错误码上。
 */
export const ERROR_CODES = [
  'UNAUTHORIZED',
  'NOT_FOUND',
  'PAYLOAD_TOO_LARGE',
  'CONFIG_INVALID',
  'PAGE_NOT_MANAGED',
  'PLAN_STALE',
  'PLAN_ALREADY_APPLIED',
  'BLOCK_CONFLICT',
  'BLOCK_MALFORMED',
  'IO_ERROR',
  'DB_ERROR',
  'MODEL_UNAVAILABLE',
  'RECOVERY_UNSAFE',
  'OPEN_FAILED',
  'INTERNAL',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** 给人看的说明：说清发生了什么，不用工程术语。 */
export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  UNAUTHORIZED: '访问被拒绝，本次会话的访问口令无效。',
  NOT_FOUND: '请求的内容不存在。',
  PAYLOAD_TOO_LARGE: '这次请求的内容太大，已停止处理。',
  CONFIG_INVALID: '配置有误，无法继续。',
  PAGE_NOT_MANAGED: '该页面不是由 LintWiki 生成的，因此不会被自动修改。',
  PLAN_STALE: '文件在预览之后又被修改过，为避免覆盖你的编辑，本次操作已取消。',
  PLAN_ALREADY_APPLIED: '这次变更已经应用过了，不会重复写入。',
  BLOCK_CONFLICT: '自动生成区域的內容被手动改过，为保留你的修改，本次未写入。',
  BLOCK_MALFORMED: '自动生成区域的标记不完整或顺序有误，无法安全写入。',
  IO_ERROR: '读写文件时出错。',
  DB_ERROR: '本地索引数据异常。',
  MODEL_UNAVAILABLE: '所选模型服务当前不可用。',
  RECOVERY_UNSAFE: '上次写入没有完成，且页面内容已被其他程序改动，无法自动恢复到一致状态。',
  OPEN_FAILED: '无法打开系统窗口。',
  INTERNAL: '发生了内部错误。',
};

/** 下一步该做什么，避免用户停在错误页。 */
export const ERROR_HINTS: Record<ErrorCode, string> = {
  UNAUTHORIZED: '请从 LintWiki 启动时给出的地址重新打开界面。',
  NOT_FOUND: '请返回首页重新选择。',
  PAYLOAD_TOO_LARGE: '请减少请求内容后重试。',
  CONFIG_INVALID: '请打开配置文件，按提示修正后重试。',
  PAGE_NOT_MANAGED: '请改用其他页面，或手动加入自动生成标记后再试。',
  PLAN_STALE: '请重新预览变更，确认后再应用。',
  PLAN_ALREADY_APPLIED: '如需再次写入，请重新预览并生成新的变更。',
  BLOCK_CONFLICT: '请先把 sources 里对应的行改成与页面完全一致（含「（来源：…）」后缀、行号不变），重新预览后再应用。',
  BLOCK_MALFORMED: '请检查开始/结束标记是否成对，修复后重新预览。',
  IO_ERROR: '请检查目标目录是否存在、是否被其他程序占用。',
  DB_ERROR: '请关闭 LintWiki 后删除本地索引目录并重新扫描。',
  MODEL_UNAVAILABLE: '请检查模型配置或网络，或切换为本地生成方式。',
  RECOVERY_UNSAFE: '请先自行核对这些页面的内容，确认无误后再重新扫描并生成。',
  OPEN_FAILED: '请手动在文件资源管理器中打开下方路径；若每次都无法打开，可能是系统限制或安全软件拦截。',
  INTERNAL: '请重试；若持续出现，请导出日志以便排查。',
};

export const ERROR_HTTP_STATUS: Record<ErrorCode, number> = {
  UNAUTHORIZED: 401,
  NOT_FOUND: 404,
  PAYLOAD_TOO_LARGE: 413,
  CONFIG_INVALID: 400,
  PAGE_NOT_MANAGED: 409,
  PLAN_STALE: 409,
  PLAN_ALREADY_APPLIED: 409,
  BLOCK_CONFLICT: 409,
  BLOCK_MALFORMED: 422,
  IO_ERROR: 500,
  DB_ERROR: 500,
  MODEL_UNAVAILABLE: 503,
  RECOVERY_UNSAFE: 409,
  OPEN_FAILED: 500,
  INTERNAL: 500,
};

/** 0=成功，1=有 Lint 问题，2=操作失败。 */
export const ERROR_EXIT_CODE: Record<ErrorCode, number> = {
  UNAUTHORIZED: 2,
  NOT_FOUND: 2,
  PAYLOAD_TOO_LARGE: 2,
  CONFIG_INVALID: 2,
  PAGE_NOT_MANAGED: 2,
  PLAN_STALE: 2,
  PLAN_ALREADY_APPLIED: 2,
  BLOCK_CONFLICT: 2,
  BLOCK_MALFORMED: 2,
  IO_ERROR: 2,
  DB_ERROR: 2,
  MODEL_UNAVAILABLE: 2,
  RECOVERY_UNSAFE: 2,
  OPEN_FAILED: 2,
  INTERNAL: 2,
};

export interface PublicError {
  code: ErrorCode;
  message: string;
  hint: string;
  details?: Record<string, unknown>;
}

export class LintWikiError extends Error {
  readonly code: ErrorCode;
  readonly details?: Record<string, unknown>;
  /** 面向用户的安全中文细节（构造方明确声明，不含内部堆栈）。 */
  readonly detailMessage?: string;

  constructor(
    code: ErrorCode,
    init?: { cause?: unknown; details?: Record<string, unknown>; detailMessage?: string },
  ) {
    super(
      init?.detailMessage ? `${ERROR_MESSAGES[code]}（${init.detailMessage}）` : ERROR_MESSAGES[code],
      init?.cause === undefined ? undefined : { cause: init.cause },
    );
    this.name = 'LintWikiError';
    this.code = code;
    if (init?.details) this.details = init.details;
    if (init?.detailMessage) this.detailMessage = init.detailMessage;
  }
}

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}

/**
 * 对外只暴露稳定字段。原始异常信息可能包含路径、密钥或内部地址，必须丢弃。
 */
export function toPublicError(error: unknown): PublicError {
  if (error instanceof LintWikiError) {
    // detailMessage 由构造方显式提供的中文原因组成，安全透传给前端 details.reason；
    // 绝不从 error.message 里截取，避免夹带英文异常文本或路径。
    const details = error.detailMessage !== undefined
      ? { ...(error.details ?? {}), ...(typeof error.details?.reason === 'string' ? {} : { reason: error.detailMessage }) }
      : error.details;
    return {
      code: error.code,
      message: ERROR_MESSAGES[error.code],
      hint: ERROR_HINTS[error.code],
      ...(details ? { details } : {}),
    };
  }
  return { code: 'INTERNAL', message: ERROR_MESSAGES.INTERNAL, hint: ERROR_HINTS.INTERNAL };
}
