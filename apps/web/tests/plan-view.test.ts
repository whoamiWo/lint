import { describe, expect, it } from 'vitest';
import { applyOutcomeNotice, blockActionLabel, pageActionLabel, pageReasonLabel, skippedReasonLabel } from '../src/plan-view';

describe('计划里被跳过来源的原因', () => {
  it('已知错误码翻成人话，用户才知道要改什么', () => {
    expect(skippedReasonLabel('unmapped')).toBe('未配置页面映射');
    expect(skippedReasonLabel('invalid_page_key')).toBe('页面标识不合法');
    expect(skippedReasonLabel('block_malformed')).toBe('区块标记损坏');
    expect(skippedReasonLabel('not_managed')).toBe('不是自动生成的页面');
  });

  it('未知原因按原样显示，不编造文案', () => {
    expect(skippedReasonLabel('weird_reason')).toBe('weird_reason');
  });

  it('页面级跳过原因翻成人话', () => {
    expect(pageReasonLabel('unknown_baseline')).toBe('区块缺少基线，已跳过这一页');
    expect(pageReasonLabel('conflict')).toBe('区块被手动改过，已跳过这一页');
    expect(pageReasonLabel('source_deleted_page_preserved')).toBe('来源文件已删除，页面保留不覆盖');
    expect(pageReasonLabel('mystery')).toBe('mystery');
  });

  it('页面级原因与区块动作都有中文标签', () => {
    expect(pageActionLabel('source_removed')).toBe('来源已删除');
    expect(pageActionLabel('create')).toBe('新建');
    expect(blockActionLabel('unknown_baseline')).toBe('缺少基线');
    expect(pageActionLabel('mystery')).toBe('mystery');
  });
});

describe('应用变更的结果转化为一句提示', () => {
  it('全部成功时不打扰用户', () => {
    expect(applyOutcomeNotice({ indexUpdated: true, lintUpdated: true })).toBeNull();
  });

  it('阶段 B/C 失败必须明说「页面已写入、但没做完」，不能让用户以为全部成功', () => {
    const notice = applyOutcomeNotice({
      indexUpdated: false,
      lintUpdated: false,
      partialFailure: { stage: 'index', message: '索引写入失败。' },
      requiresDoctor: true,
    });
    expect(notice).not.toBeNull();
    expect(notice).toContain('页面已写入');
    expect(notice).toContain('更新索引');
    expect(notice).toContain('索引写入失败。');
    expect(notice).toContain('doctor');
  });

  it('只有 requiresDoctor 时也给一句可执行的提示', () => {
    const notice = applyOutcomeNotice({ requiresDoctor: true });
    expect(notice).toContain('doctor');
  });
});
