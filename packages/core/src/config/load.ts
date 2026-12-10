import { LintWikiError } from '../errors/codes.js';
import { parseConfig, type LintWikiConfig } from './schema.js';

/** 从 JSON.parse 的消息里挖出人能用的位置，挖不到就退回通用说法。 */
function jsonLocation(message: string): string {
  const lineColumn = /line (\d+) column (\d+)/.exec(message);
  if (lineColumn) return `第 ${lineColumn[1]} 行第 ${lineColumn[2]} 列附近`;
  const position = /position (\d+)/.exec(message);
  if (position) return `第 ${position[1]} 个字符附近`;
  return '语法有误';
}

/**
 * 把配置文件文本解析成配置对象。
 *
 * JSON 语法错与字段不合法是两类完全不同的问题，修法也不同：前者要去看括号和逗号，
 * 后者要去看某个字段的取值。曾经两者共用一句「配置文件不是合法的 JSON」，
 * 用户明明写的是合法 JSON（只是字段名打错），却被告知 JSON 不合法，
 * 结果往往是删掉整份配置重来，真正的原因一次都没露过面。
 */
export function parseConfigText(raw: string, configPath: string): LintWikiConfig {
  let value: unknown;
  try {
    value = JSON.parse(raw) as unknown;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new LintWikiError('CONFIG_INVALID', {
      detailMessage: `配置文件不是合法的 JSON（${jsonLocation(message)}），请修正语法后重试。`,
      details: { configPath, problem: 'json_syntax' },
      cause: error,
    });
  }

  try {
    return parseConfig(value);
  } catch (error) {
    if (!(error instanceof LintWikiError)) throw error;
    const indexPath = typeof error.details?.path === 'string' ? error.details.path : '';
    const rawReason = typeof error.details?.reason === 'string' ? error.details.reason : '';
    // strict 模式下的未知键，zod 给的 path 是对象根本身（空串），键名只存在于 message 里。
    const unrecognized = /Unrecognized key[^:]*:\s*(.+)$/i.exec(rawReason);
    const unknownKeys = unrecognized?.[1]?.replace(/['"]/g, '').trim() ?? '';
    const field = indexPath || unknownKeys;
    const reason = unknownKeys ? '不认识的配置项，可能是拼写错误' : rawReason;
    const detailMessage = unknownKeys
      ? `配置里有不认识的项：${unknownKeys}，可能是拼写错误。`
      : field
        ? `配置项 ${field} 不合法：${reason}。`
        : `配置内容不合法：${reason}。`;
    throw new LintWikiError('CONFIG_INVALID', {
      detailMessage,
      details: {
        configPath,
        problem: 'schema',
        field,
        reason,
        issueCount: typeof error.details?.issueCount === 'number' ? error.details.issueCount : 1,
      },
      cause: error,
    });
  }
}
