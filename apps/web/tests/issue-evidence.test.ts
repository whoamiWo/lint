import { describe, expect, it } from 'vitest';
import { visibleEvidence } from '../src/issue-evidence';

function issue(ruleId: string, evidence: string) {
  return { id: 'i1', ruleId, severity: 'error', status: 'open', pageKey: 'deploy', blockKey: null, line: 9, message: 'm', hint: 'h', evidence };
}

describe('问题列表里的定位信息', () => {
  it('断链要显示指向哪个页面', () => {
    // 回归：IssueList 声明了 evidence 却从不渲染，
    // 用户在列表里只看到「链接指向了不存在的页面」和行号，不知道是哪条链接。
    const view = visibleEvidence(issue('LINK_BROKEN', '不存在页面'));
    expect(view).toEqual({ text: '不存在页面' });
  });

  it('缺失来源要显示条目原文', () => {
    const view = visibleEvidence(issue('SOURCE_MISSING', '- 这条结论没标来源'));
    expect(view?.text).toContain('这条结论没标来源');
  });

  it('运行套件的内部指纹 evidence 不展示', () => {
    // 回归：run-suite 的 BLOCK_BASELINE_MISSING evidence 是
    // `unknown_baseline:entries:none` 这类内部指纹，白名单放行后直接
    // 展示成一行看不懂的英文标识。engine 那条「区块 x 没有已知基线」是可读的，保留。
    expect(visibleEvidence(issue('BLOCK_BASELINE_MISSING', 'unknown_baseline:entries:none'))).toBeUndefined();
    expect(visibleEvidence(issue('BLOCK_BASELINE_MISSING', 'conflict:entries:abc123'))).toBeUndefined();
    expect(visibleEvidence(issue('BLOCK_BASELINE_MISSING', '区块 entries 没有已知基线'))).toEqual({
      text: '区块 entries 没有已知基线',
    });
  });

  it('内部标识不展示给用户', () => {
    // CLAIM_LOW_EVIDENCE 的 evidence 是 claimKey:confidence，纯内部噪音。
    expect(visibleEvidence(issue('CLAIM_LOW_EVIDENCE', 'a'.repeat(64) + ':unknown'))).toBeUndefined();
    // CLAIM_CONFLICT 的 evidence 以冲突指纹开头。
    expect(visibleEvidence(issue('CLAIM_CONFLICT', 'b'.repeat(64) + ':缓存:过期'))).toBeUndefined();
    // AUTO_BLOCK_CONFLICT 的 evidence 是 action:blockKey:hash。
    expect(visibleEvidence(issue('AUTO_BLOCK_CONFLICT', 'conflict:entries:abc123'))).toBeUndefined();
  });

  it('空页面的 evidence 只是 pageKey，与列表标题重复，不再展示', () => {
    expect(visibleEvidence(issue('EMPTY_PAGE', 'deploy'))).toBeUndefined();
  });

  it('区块基线缺失的说明可读，展示', () => {
    const view = visibleEvidence(issue('BLOCK_BASELINE_MISSING', '区块 entries 没有已知基线'));
    expect(view?.text).toContain('entries');
  });

  it('未知规则不冒险展示', () => {
    expect(visibleEvidence(issue('SOME_NEW_RULE', 'whatever'))).toBeUndefined();
  });
});
