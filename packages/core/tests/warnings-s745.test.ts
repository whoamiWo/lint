import '@lintwiki/core/runtime/silence';
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');

describe('CLI 启动 stderr（S7.45）', () => {
  it('正式入口不泄漏 node:sqlite 实验警告', () => {
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'apps/cli/src/main.ts', '--help'], {
      cwd: root,
      encoding: 'utf8',
    });
    expect(result.status).toBe(0);
    expect(result.stderr).not.toContain('ExperimentalWarning');
    expect(result.stdout).toContain('LintWiki');
  });
});
