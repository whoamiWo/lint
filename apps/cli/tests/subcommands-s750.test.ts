import { describe, expect, it } from 'vitest';
import { runAsync } from '../src/index';

function output() {
  let text = '';
  return { io: { out: (value: string) => { text += value; }, err: (value: string) => { text += value; } }, text: () => text };
}

describe('CLI 子命令边界（S7.50）', () => {
  it.each([
    ['claims', 'acceot'],
    ['claims', 'list', 'extra'],
    ['conflicts', 'reslove'],
    ['conflicts', 'list', 'extra'],
  ])('%s %s 不能静默退化为 list', async (...argv) => {
    const io = output();
    expect(await runAsync(argv, io.io)).toBe(2);
    expect(io.text()).toContain('子命令或参数');
  });
});
