import { describe, expect, it } from 'vitest';
import { runDoctorCommand } from '../src/commands/doctor';

describe('doctor 选项边界（S7.50）', () => {
  it('recover 与 mark-completed 互斥，不能绕过恢复门禁', async () => {
    let output = '';
    expect(await runDoctorCommand({ cwd: process.cwd(), runId: 'r1', recover: true, markCompleted: true, out: (text) => { output += text; } })).toBe(2);
    expect(output).toContain('不能同时');
  });
});
