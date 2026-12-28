import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/api';
import { loadOverview } from '../src/overview';

function stubApi(overrides: Record<string, unknown>) {
  const calls: string[] = [];
  const base: Record<string, unknown> = {
    status: async () => {
      calls.push('status');
      return { needsInit: false };
    },
    issues: async () => {
      calls.push('issues');
      return { issues: [{ id: 'i1' }] };
    },
    recovery: async () => {
      calls.push('recovery');
      return { reports: [{ runId: 'r1' }] };
    },
    claims: async () => {
      calls.push('claims');
      return [{ claimKey: 'c1' }];
    },
    conflicts: async () => {
      calls.push('conflicts');
      return { conflicts: [{ conflictKey: 'k1' }] };
    },
    pages: async () => {
      calls.push('pages');
      return { pages: [{ pageKey: 'cache', path: 'cache.md' }] };
    },
  };
  const merged: Record<string, unknown> = { ...base, ...overrides };
  // 覆盖项也要记录调用，否则调用序列断言不真实。
  for (const [name, fn] of Object.entries(overrides)) {
    merged[name] = async (...args: unknown[]) => {
      calls.push(name);
      return (fn as (...a: unknown[]) => unknown)(...args);
    };
  }
  return { api: merged as never, calls };
}

describe('首页数据加载', () => {
  it('未初始化时只拉 status，不进初始化向导之外的请求', async () => {
    // 回归：并行拉取让整批 Promise 失败，status 丢失，
    // 用户看到「配置有误，无法继续」而不是初始化向导。
    const { api, calls } = stubApi({
      status: async () => ({ needsInit: true }),
      issues: async () => {
        throw new ApiError(400, 'CONFIG_INVALID', '配置有误，无法继续。');
      },
      claims: async () => {
        throw new ApiError(400, 'CONFIG_INVALID', '配置有误，无法继续。');
      },
      conflicts: async () => {
        throw new ApiError(400, 'CONFIG_INVALID', '配置有误，无法继续。');
      },
      recovery: async () => {
        throw new ApiError(400, 'CONFIG_INVALID', '配置有误，无法继续。');
      },
    });

    const bundle = await loadOverview(api);
    expect(bundle.needsInit).toBe(true);
    expect(bundle.status).toMatchObject({ needsInit: true });
    expect(calls).toEqual(['status']);
    expect(bundle.issues).toEqual([]);
    expect(bundle.claims).toEqual([]);
  });

  it('单个区块接口失败只让该区块空缺并列出原因，不抹掉整个首页', async () => {
    // 回归：Promise.all 全有或全无，claims 接口一次失败就把 status 也丢掉，
    // 用户看到的是整个界面报错，而不是「只有这一块暂时不可用」。
    const { api } = stubApi({
      claims: async () => {
        throw new ApiError(500, 'DB_ERROR', '索引已损坏，需要重建。');
      },
    });
    const bundle = await loadOverview(api);
    expect(bundle.needsInit).toBe(false);
    expect(bundle.status).toMatchObject({ needsInit: false });
    expect(bundle.issues).toEqual([{ id: 'i1' }]);
    expect(bundle.conflicts).toEqual([{ conflictKey: 'k1' }]);
    expect(bundle.recovery).toEqual([{ runId: 'r1' }]);
    expect(bundle.claims).toEqual([]);
    expect(bundle.sectionErrors).toEqual(['候选结论']);
  });

  it('已初始化时汇总全部数据', async () => {
    const { api, calls } = stubApi({});
    const bundle = await loadOverview(api);
    expect(bundle.needsInit).toBe(false);
    expect(bundle.issues).toEqual([{ id: 'i1' }]);
    expect(bundle.claims).toEqual([{ claimKey: 'c1' }]);
    expect(bundle.conflicts).toEqual([{ conflictKey: 'k1' }]);
    expect(bundle.recovery).toEqual([{ runId: 'r1' }]);
    expect(bundle.pages).toEqual([{ pageKey: 'cache', path: 'cache.md' }]);
    expect(calls).toEqual(['status', 'issues', 'recovery', 'claims', 'conflicts', 'pages']);
    expect(bundle.sectionErrors).toEqual([]);
  });
});
