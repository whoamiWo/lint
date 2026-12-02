import { describe, expect, it } from 'vitest';
import { parseArgs, COMMAND_SPECS } from '../src/args';

describe('CLI 参数解析：--flag=value 与未知标志', () => {
  it('等号形式与空格形式都解析出取值', () => {
    const result = parseArgs(['apply', '--plan=abc-123', '--root=/tmp/ws', '--json'], COMMAND_SPECS['apply']!);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.args.values.get('--plan')).toBe('abc-123');
    expect(result.args.values.get('--root')).toBe('/tmp/ws');
    expect(result.args.booleans.has('--json')).toBe(true);
  });

  it('同一标志出现多次时取最后一次', () => {
    const result = parseArgs(['doctor', '--run', 'a', '--run=b'], COMMAND_SPECS['doctor']!);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.args.values.get('--run')).toBe('b');
  });

  it('未知标志报错——apply --dry-run 绝不能被静默吞掉', () => {
    // 血案：`apply --dry-run` 曾真实改写 Wiki。
    const result = parseArgs(['apply', '--dry-run'], COMMAND_SPECS['apply']!);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('--dry-run');
  });

  it('空等号（环境变量没展开）按缺值报错，不回退到当前目录', () => {
    // 血案：`apply --root=` 曾在 cwd 下建 wiki 并写入。
    const result = parseArgs(['apply', '--root='], COMMAND_SPECS['apply']!);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('--root');
  });

  it('布尔标志带值是拼写错误，必须报错而不是猜', () => {
    const result = parseArgs(['preview', '--json=true'], COMMAND_SPECS['preview']!);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('--json');
  });

  it('位置参数按顺序保留（search 查询词、claims 子命令）', () => {
    const result = parseArgs(['缓存', '策略', '--json'], COMMAND_SPECS['search']!);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.args.positionals).toEqual(['缓存', '策略']);
  });

  it('--port=7820 能解析出端口（曾静默监听默认端口）', () => {
    const result = parseArgs(['serve', '--port=7820', '--no-open'], COMMAND_SPECS['serve']!);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.args.values.get('--port')).toBe('7820');
  });
});
