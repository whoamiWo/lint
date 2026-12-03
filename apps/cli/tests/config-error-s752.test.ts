import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { loadConfigFromWorkspace } from '../src/commands/preview';
describe('CLI 配置诊断（S7.52）', () => {
  it('损坏 JSON 映射 CONFIG_INVALID，不泄漏 SyntaxError', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lw52-'));
    const file = join(root, '.lintwiki/config.json'); await mkdir(dirname(file), { recursive: true }); await writeFile(file, '{');
    await expect(loadConfigFromWorkspace(root)).rejects.toMatchObject({ code: 'CONFIG_INVALID' });
  });
});
