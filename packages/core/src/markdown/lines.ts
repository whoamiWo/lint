/**
 * 全仓库唯一的「把文本切成行」实现。
 *
 * 契约：CRLF、孤立 CR、LF 都算行结束符；返回的行内容不含结束符。
 * 所有需要行号的消费者（抽取、frontmatter、区块解析、claim 归一）必须共用它，
 * 否则同一份文件在不同模块里被切成不同的行，行号契约整体失效。
 */
export function splitLines(raw: string): string[] {
  return raw.split(/\r\n|\r|\n/);
}

export interface SourceLine {
  /** 行内容在原文中的 UTF-16 起始偏移。 */
  start: number;
  /** 行内容结束偏移（不含结束符）。 */
  contentEnd: number;
  /** 下一行起始偏移（含结束符）。 */
  next: number;
  content: string;
}

/** 带偏移的行切分：区块解析需要按偏移替换内容，不能只拿行文本。 */
export function splitLinesWithOffsets(raw: string): SourceLine[] {
  const result: SourceLine[] = [];
  let start = 0;
  while (start < raw.length) {
    // 找最近的行结束符：\n、孤立 \r、\r\n 三者取最先出现的。
    let end = raw.length;
    let endLength = 0;
    for (let index = start; index < raw.length; index += 1) {
      const char = raw[index];
      if (char === '\n') {
        end = index;
        endLength = 1;
        break;
      }
      if (char === '\r') {
        end = index;
        endLength = raw[index + 1] === '\n' ? 2 : 1;
        break;
      }
    }
    result.push({ start, contentEnd: end, next: end + endLength, content: raw.slice(start, end) });
    start = end + endLength;
  }
  return result;
}
