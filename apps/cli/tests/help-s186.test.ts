import { describe, expect, it } from 'vitest';
import { runAsync } from '../src/index';

function output() {
  let out = '';
  let err = '';
  return {
    io: { out: (value: string) => { out += value; }, err: (value: string) => { err += value; } },
    out: () => out,
    err: () => err,
  };
}

describe('CLI 子命令 --help', () => {
  it.each([
    [['apply', '--help'], 'apply'],
    [['apply', '-h'], 'apply'],
    [['preview', '--help'], 'preview'],
    [['serve', '--help'], 'serve'],
    [['claims', 'accept', '--help'], 'claims'],
    [['apply', '--help', '--unknown-flag'], 'apply'],
  ] as const)('%s 显示该命令帮助并退出 0，不创建工作区文件', async (argv, expectedCommand) => {
    const io = output();
    const code = await runAsync(argv, io.io, 'C:/nonexistent-lintwiki-workspace-s186');
    expect(code).toBe(0);
    expect(io.out()).toContain('用法');
    expect(io.out()).toContain(expectedCommand);
    expect(io.err()).toBe('');
  });
});
