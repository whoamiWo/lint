import { describe, expect, it } from 'vitest';
import { SETUP_DEFAULTS } from '../src/components/SetupWizard';

describe('初始化向导默认值', () => {
  it('默认策略不需要任何前置数据就能映射页面', () => {
    // 回归：默认 frontmatter 时，普通 Markdown 全部 unmapped，
    // 用户走完向导得到一个空 Wiki，且界面上没有任何解释。
    expect(SETUP_DEFAULTS.strategy).toBe('directory');
  });
});
