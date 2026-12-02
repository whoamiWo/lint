import { describe, expect, it } from 'vitest';
import { LINT_RULES, isBlockingRule, ruleLayer, ruleSeverity, ruleMessage } from '@lintwiki/core/lint/rules';
import { fingerprintIssue, legacyFingerprintIssue } from '@lintwiki/core/lint/fingerprint';

describe('Lint 规则表', () => {
  it('L0 规则 8 条、L2 规则 2 条，均有严重度与用户文案', () => {
    const all = Object.entries(LINT_RULES);
    expect(all).toHaveLength(10);
    expect(all.filter(([, rule]) => rule.layer === 'L0')).toHaveLength(8);
    expect(all.filter(([, rule]) => rule.layer === 'L2')).toHaveLength(2);
    for (const [id, rule] of all) {
      expect(rule.severity, id).toMatch(/^(error|warning|info)$/);
      expect(rule.message.length, id).toBeGreaterThan(4);
      expect(rule.hint.length, id).toBeGreaterThan(4);
    }
  });

  it('只有 L0 的 error 规则可以阻断写入', () => {
    expect(isBlockingRule('AUTO_BLOCK_CONFLICT')).toBe(true);
    expect(isBlockingRule('LINK_BROKEN')).toBe(true);
    expect(isBlockingRule('SOURCE_MISSING')).toBe(false);
    expect(isBlockingRule('CLAIM_CONFLICT')).toBe(false);
    expect(ruleLayer('CLAIM_CONFLICT')).toBe('L2');
  });

  it('错误级规则文案不暴露内部实现名', () => {
    for (const rule of Object.values(LINT_RULES)) {
      expect(rule.message).not.toMatch(/BLOCK_BASELINE_MISSING|sha256|undefined/);
    }
  });

  it('ruleSeverity / ruleMessage 可查询', () => {
    expect(ruleSeverity('LINK_BROKEN')).toBe('error');
    expect(ruleSeverity('EMPTY_PAGE')).toBe('info');
    expect(ruleMessage('SOURCE_DELETED')).toContain('来源');
  });
});

describe('issue 指纹', () => {
  const base = {
    ruleId: 'LINK_BROKEN' as const,
    pageKey: 'topics/cache',
    blockKey: null,
    line: 12,
    evidence: 'topics/missing',
  };

  it('同输入得到同指纹，且为 64 位十六进制', () => {
    expect(fingerprintIssue(base)).toBe(fingerprintIssue({ ...base }));
    expect(fingerprintIssue(base)).toMatch(/^[a-f0-9]{64}$/);
  });

  it('定位或证据变化则指纹变化', () => {
    const fingerprint = fingerprintIssue(base);
    expect(fingerprintIssue({ ...base, pageKey: 'topics/auth' })).not.toBe(fingerprint);
    expect(fingerprintIssue({ ...base, evidence: 'topics/other' })).not.toBe(fingerprint);
    expect(fingerprintIssue({ ...base, ruleId: 'EMPTY_PAGE' })).not.toBe(fingerprint);
  });

  it('指纹与时间无关，可跨运行复现', () => {
    expect(fingerprintIssue({ ...base })).toBe(fingerprintIssue({ ...base }));
  });

  it('证据为空与非空不产生相同指纹', () => {
    expect(fingerprintIssue({ ...base, evidence: '' })).not.toBe(fingerprintIssue({ ...base }));
  });

  it('行号不参与指纹：插入几行不该让同一问题变成「新问题」', () => {
    // 回归：旧指纹含行号，页面顶部加两行后 muted 的裁决失效，问题以 open 身份复活。
    const legacy = legacyFingerprintIssue({ ...base, line: 3 });
    expect(fingerprintIssue(base)).toBe(fingerprintIssue({ ...base }));
    expect(fingerprintIssue(base)).not.toBe(legacy);
    expect(legacy).toBe(legacyFingerprintIssue({ ...base, line: 3 }));
    expect(legacy).not.toBe(legacyFingerprintIssue({ ...base, line: 4 }));
  });
});
