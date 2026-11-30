import { describe, expect, it } from 'vitest';
import { run } from '../src/index';

function capture() {
  let stdout = '';
  let stderr = '';
  return {
    io: { out: (text: string) => (stdout += text), err: (text: string) => (stderr += text) },
    stdout: () => stdout,
    stderr: () => stderr,
  };
}

describe('CLI 基础契约', () => {
  it('--version 输出版本并返回 0', () => {
    const output = capture();
    expect(run(['--version'], output.io)).toBe(0);
    expect(output.stdout()).toMatch(/\d+\.\d+\.\d+/);
  });

  it('--help 输出用法并返回 0', () => {
    const output = capture();
    expect(run(['--help'], output.io)).toBe(0);
    expect(output.stdout()).toContain('lintwiki');
  });

  it('未知命令返回 2，并提供人类可读提示', () => {
    const output = capture();
    expect(run(['not-a-command'], output.io)).toBe(2);
    expect(output.stderr()).toContain('未知');
    expect(output.stderr()).not.toContain('undefined');
  });
});
