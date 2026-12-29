import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { ApiError, createApi } from '../src/api';

interface Call {
  url: string;
  init: RequestInit;
}

function mockFetch(response: { status?: number; body?: unknown; jsonThrows?: boolean; rawText?: string }) {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    const text = response.rawText ?? JSON.stringify(response.body ?? {});
    return {
      ok: (response.status ?? 200) < 400,
      status: response.status ?? 200,
      text: async () => {
        if (response.jsonThrows) throw new SyntaxError('Unexpected token <');
        return text;
      },
      json: async () => {
        if (response.jsonThrows) throw new SyntaxError('Unexpected token <');
        return response.body ?? {};
      },
    } as unknown as Response;
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Web API 客户端', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it('所有请求都带 Bearer 口令', async () => {
    const calls = mockFetch({ body: { ok: true } });
    const api = createApi({ token: 'secret-token' });
    await api.status();
    expect((calls[0]?.init.headers as Record<string, string>).authorization).toBe('Bearer secret-token');
  });

  it('无请求体时不发 content-type，有请求体时才发 JSON', async () => {
    const calls = mockFetch({ body: { ok: true } });
    const api = createApi({ token: 't' });
    await api.issues();
    await api.preview();
    await api.adjudicate('issue-1', 'accept');
    expect((calls[0]?.init.headers as Record<string, string>)['content-type']).toBeUndefined();
    expect(calls[1]?.init.method).toBe('POST');
    expect((calls[1]?.init.headers as Record<string, string>)['content-type']).toBeUndefined();
    expect(calls[2]?.init.method).toBe('POST');
    expect((calls[2]?.init.headers as Record<string, string>)['content-type']).toBe('application/json');
  });

  it('错误响应转成 ApiError，保留状态码与错误码', async () => {
    mockFetch({ status: 409, body: { code: 'PLAN_STALE', message: '文件在预览之后又被修改过。' } });
    const api = createApi({ token: 't' });
    const error = await api.apply('plan-1').catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(409);
    expect((error as ApiError).code).toBe('PLAN_STALE');
    expect((error as ApiError).message).toBe('文件在预览之后又被修改过。');
  });

  it('错误响应缺少字段时有兜底文案，不会得到 undefined', async () => {
    mockFetch({ status: 500, body: {} });
    const api = createApi({ token: 't' });
    const error = (await api.status().catch((cause: unknown) => cause)) as ApiError;
    expect(error.code).toBe('HTTP_ERROR');
    expect(error.message).toBe('请求失败');
  });

  it('搜索关键词做 URL 编码，中文与特殊字符不会破坏查询串', async () => {
    const calls = mockFetch({ body: { query: 'a&b=c', hits: [] } });
    const api = createApi({ token: 't' });
    await api.search('a&b=c');
    expect(calls[0]?.url).toBe('/api/search?q=a%26b%3Dc');
  });

  it('页面 key 与计划 id 做 URL 编码', async () => {
    const calls = mockFetch({ body: {} });
    const api = createApi({ token: 't' });
    await api.page('缓存/策略');
    await api.apply('id with space');
    expect(calls[0]?.url).toBe('/api/pages/%E7%BC%93%E5%AD%98%2F%E7%AD%96%E7%95%A5');
    expect(calls[1]?.url).toBe('/api/plans/id%20with%20space/apply');
  });

  it('baseUrl 被前置到每个请求', async () => {
    const calls = mockFetch({ body: {} });
    const api = createApi({ token: 't', baseUrl: 'http://127.0.0.1:7420' });
    await api.status();
    expect(calls[0]?.url).toBe('http://127.0.0.1:7420/api/status');
  });

  it('裁决请求体是可序列化 JSON', async () => {
    const calls = mockFetch({ body: {} });
    const api = createApi({ token: 't' });
    await api.adjudicate('issue-1', 'mute', '稍后再看');
    expect(calls[0]?.url).toBe('/api/issues/issue-1/adjudicate');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ decision: 'mute', note: '稍后再看' });
  });

  it('新增的首页接口指向正确路由与方法', async () => {
    const calls = mockFetch({ body: { ok: true } });
    const api = createApi({ token: 't' });
    await api.pages();
    await api.scan();
    await api.sourceStatus();
    await api.loadSample();
    expect(calls.map((item) => `${item.init.method ?? 'GET'} ${item.url}`)).toEqual([
      'GET /api/pages',
      'POST /api/scan',
      'GET /api/source-status',
      'POST /api/sample',
    ]);
  });

  it('应用变更显式携带确认标记', async () => {
    const calls = mockFetch({ body: {} });
    const api = createApi({ token: 't' });
    await api.apply('p1');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ confirm: true });
    await api.apply('p1', ['a', 'b']);
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({ confirm: true, pageKeys: ['a', 'b'] });
  });
});

describe('非 JSON 响应', () => {
  it('200 但内容不是 JSON（如代理返回 HTML 错误页）时给出明确错误，而非「操作失败」', async () => {
    mockFetch({ status: 200, rawText: '<html><body>Bad Gateway</body></html>' });
    const api = createApi({ token: 't' });
    const error = (await api.status().catch((cause: unknown) => cause)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('BAD_RESPONSE');
    expect(error.message).toContain('无法解析');
  });

  it('非 2xx 且响应体不是 JSON 时保留 HTTP 状态码', async () => {
    mockFetch({ status: 502, rawText: '<html>Bad Gateway</html>' });
    const api = createApi({ token: 't' });
    const error = (await api.status().catch((cause: unknown) => cause)) as ApiError;
    expect(error.status).toBe(502);
    expect(error.code).toBe('BAD_RESPONSE');
  });
});

describe('错误体里的提示与细节', () => {
  it('保留服务端给的 hint 与 details，界面才能告诉用户该怎么做', async () => {
    // 回归：ApiError 只留 message，「无法打开系统窗口」时不显示路径，
    // 用户既不知道失败在哪，也没法手动打开。
    mockFetch({
      status: 500,
      body: {
        code: 'OPEN_FAILED',
        message: '无法打开系统窗口。',
        hint: '请手动在文件资源管理器中打开下方路径。',
        details: { path: 'C:/wiki' },
      },
    });
    const api = createApi({ token: 't' });
    const error = (await api.open({ target: 'wiki' }).catch((cause: unknown) => cause)) as ApiError;
    expect(error.hint).toBe('请手动在文件资源管理器中打开下方路径。');
    expect(error.details).toEqual({ path: 'C:/wiki' });
  });

  it('没有 hint/details 时为 undefined，不编造文案', async () => {
    mockFetch({ status: 400, body: { code: 'CONFIG_INVALID', message: '配置有误，无法继续。' } });
    const api = createApi({ token: 't' });
    const error = (await api.status().catch((cause: unknown) => cause)) as ApiError;
    expect(error.hint).toBeUndefined();
    expect(error.details).toBeUndefined();
  });
});

describe('搜索高亮词与 MATCH 清洗一致（S7.45）', () => {
  it('分隔标点而不拼接，剔除引号与星号', async () => {
    const { highlightTerms } = await import('../src/search-tokenize');
    expect(highlightTerms('node.js')).toEqual(['node', 'js']);
    expect(highlightTerms('"缓存"*')).toEqual(['缓存']);
  });
});

describe('批量裁决与撤销 API', () => {
  it('调用对应端点并传 JSON body', async () => {
    const calls = mockFetch({ body: { ok: true, processed: 1, skipped: 0, undoneFiles: ['a.md'], available: true } });
    const api = createApi({ token: 't' });
    await api.batchAdjudicate(['i1'], 'mute', '不需要');
    await api.undoStatus();
    await api.undo();
    await api.open({ target: 'source', sourcePath: 'note.md', line: 4 });
    expect(calls.map((call) => `${call.init.method ?? 'GET'} ${call.url}`)).toEqual([
      'POST /api/issues/batch',
      'GET /api/undo',
      'POST /api/undo',
      'POST /api/open',
    ]);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ issueIds: ['i1'], decision: 'mute', note: '不需要' });
    expect(JSON.parse(String(calls[3]?.init.body))).toEqual({ target: 'source', sourcePath: 'note.md', line: 4 });
  });
});
