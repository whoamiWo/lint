import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ClaimPanel } from '../src/components/ClaimPanel';
import { IssueList, type IssueView } from '../src/components/IssueList';
import { RecoveryPanel, type RecoveryReportView } from '../src/components/RecoveryPanel';
import type { ClaimView } from '../src/api';

/**
 * 组件渲染测试：只用 react-dom/server，不装 jsdom。
 * 断言的是「给了这些 props 会输出什么 HTML」，包括 React 的转义行为。
 * 交互（onClick）不在这里验证 —— 那需要 DOM 环境，本轮不做。
 */

function claim(overrides: Partial<ClaimView> = {}): ClaimView {
  return {
    claimKey: 'ck-1',
    pageKey: 'cache',
    text: '缓存条目需要设置过期时间',
    sourcePath: 'sources/cache.md',
    startLine: 4,
    endLine: 5,
    provider: 'local-deterministic',
    status: 'candidate',
    ...overrides,
  };
}

function render(node: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(node);
}

describe('ClaimPanel', () => {
  it('没有候选结论时给出生成命令，而不是空列表', () => {
    const html = render(<ClaimPanel claims={[]} onDecide={() => {}} />);
    expect(html).toContain('还没有候选结论');
    expect(html).toContain('extract --source');
  });

  it('每条结论都标出页面、来源文件与起始行', () => {
    const html = render(<ClaimPanel claims={[claim()]} onDecide={() => {}} />);
    expect(html).toContain('cache');
    expect(html).toContain('来源 sources/cache.md:4');
    expect(html).toContain('local-deterministic');
    // 行号必须来自 startLine：写成 endLine 时这里会看到 :5
    expect(html).not.toContain('sources/cache.md:5');
  });

  it('只有待裁决的结论才有接受/驳回按钮', () => {
    const pending = render(<ClaimPanel claims={[claim()]} onDecide={() => {}} />);
    expect(pending).toContain('接受');
    expect(pending).toContain('驳回');

    for (const status of ['accepted', 'rejected'] as const) {
      const settled = render(<ClaimPanel claims={[claim({ status })]} onDecide={() => {}} />);
      expect(settled).not.toContain('>接受<');
      expect(settled).not.toContain('>驳回<');
    }
  });

  it('「待裁决 N 条」只数 candidate', () => {
    const html = render(
      <ClaimPanel
        claims={[claim(), claim({ claimKey: 'ck-2', status: 'accepted' }), claim({ claimKey: 'ck-3', status: 'rejected' })]}
        onDecide={() => {}}
      />,
    );
    expect(html).toContain('待裁决 1 条');
  });

  it('busy 时禁用两个按钮，避免重复提交', () => {
    const html = render(<ClaimPanel claims={[claim()]} onDecide={() => {}} busy />);
    expect(html.match(/disabled=""/g) ?? []).toHaveLength(2);
  });

  it('结论文本里的 HTML 被转义，不会变成标签', () => {
    const html = render(
      <ClaimPanel claims={[claim({ text: '<img src=x onerror=alert(1)>' })]} onDecide={() => {}} />,
    );
    expect(html).toContain('&lt;img');
    expect(html).not.toContain('<img');
  });
});

function report(overrides: Partial<RecoveryReportView> = {}): RecoveryReportView {
  return {
    runId: 'run-1234567890',
    status: 'recoverable',
    files: [],
    blockers: [],
    ...overrides,
  };
}

describe('RecoveryPanel', () => {
  it('没有记录时说明没有待恢复项', () => {
    const html = render(<RecoveryPanel reports={[]} busy={false} onRecover={() => {}} />);
    expect(html).toContain('没有待恢复记录');
  });

  it('只有可恢复的状态才提供重建索引按钮', () => {
    const recoverable = render(<RecoveryPanel reports={[report()]} busy={false} onRecover={() => {}} />);
    expect(recoverable).toContain('可以安全恢复');
    // 用按钮内容的精确形式：页脚那句「只重建索引并重跑检查」也包含这段文字。
    expect(recoverable).toContain('>重建索引并重跑检查<');

    const unsafe = render(
      <RecoveryPanel reports={[report({ status: 'failed_unsafe' })]} busy={false} onRecover={() => {}} />,
    );
    expect(unsafe).toContain('需要人工处理');
    expect(unsafe).not.toContain('>重建索引并重跑检查<');
  });

  it('未知状态原样显示，不吞掉信息', () => {
    const html = render(<RecoveryPanel reports={[report({ status: 'weird-state' })]} busy={false} onRecover={() => {}} />);
    expect(html).toContain('weird-state');
  });

  it('阻塞原因逐条列出', () => {
    const html = render(
      <RecoveryPanel
        reports={[report({ blockers: ['文件已被修改', '记录哈希不匹配'] })]}
        busy={false}
        onRecover={() => {}}
      />,
    );
    expect(html).toContain('阻塞：文件已被修改');
    expect(html).toContain('阻塞：记录哈希不匹配');
  });
});

function issue(overrides: Partial<IssueView> = {}): IssueView {
  return {
    id: 'i1',
    ruleId: 'L0_ORPHAN_LINK',
    severity: 'error',
    status: 'open',
    pageKey: 'cache',
    blockKey: 'entries',
    line: 12,
    message: '链接指向不存在的页面',
    hint: '修正链接或创建目标页面',
    evidence: '',
    ...overrides,
  };
}

describe('IssueList', () => {
  it('没有问题时给出明确结论', () => {
    const html = render(<IssueList issues={[]} onSelect={() => {}} />);
    expect(html).toContain('没有待处理问题');
  });

  it('分级标签与中文问题类型一起显示，不暴露规则 ID', () => {
    const html = render(<IssueList issues={[issue()]} onSelect={() => {}} />);
    expect(html).toContain('需处理 · 待检查项');
    expect(html).not.toContain('L0_ORPHAN_LINK');
    expect(html).toContain('cache · 条目 第 12 行');
    expect(html).toContain('title="cache · entries:12"');
    expect(html).not.toContain('cache · entries:12</span>');
    expect(html).toContain('修正链接或创建目标页面');
  });

  it('没有区块时位置里不留多余的分隔符', () => {
    const html = render(<IssueList issues={[issue({ blockKey: null, line: 3 })]} onSelect={() => {}} />);
    expect(html).toContain('cache 第 3 行');
    expect(html).not.toContain('cache · :3');
  });
});
