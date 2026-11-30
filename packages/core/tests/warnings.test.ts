import { describe, expect, it, vi } from 'vitest';
import { silenceKnownWarnings } from '@lintwiki/core/runtime/warnings';

describe('已知警告屏蔽', () => {
  it('屏蔽 SQLite 实验特性警告，但保留其他警告', async () => {
    const original = process.listeners('warning');
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      silenceKnownWarnings();
      process.emitWarning('SQLite is an experimental feature', 'ExperimentalWarning');
      process.emitWarning('some other problem', 'DeprecationWarning');
      await new Promise((resolve) => setTimeout(resolve, 10));

      const output = write.mock.calls.map((call) => String(call[0])).join('');
      expect(output).not.toContain('SQLite');
      expect(output).toContain('some other problem');
    } finally {
      for (const listener of process.listeners('warning')) process.removeListener('warning', listener);
      for (const listener of original) process.on('warning', listener);
      write.mockRestore();
    }
  });
});
