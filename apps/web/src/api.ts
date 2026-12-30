export interface ApiClientOptions {
  baseUrl?: string;
  token: string;
}

export class ApiError extends Error {
  readonly hint?: string;
  readonly details?: Record<string, unknown>;

  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    extras?: { hint?: string; details?: Record<string, unknown> },
  ) {
    super(message);
    this.name = 'ApiError';
    if (extras?.hint !== undefined) this.hint = extras.hint;
    if (extras?.details !== undefined) this.details = extras.details;
  }
}

export interface SearchHit {
  pageKey: string;
  path: string;
  snippet: string;
  score: number;
  titleMatch?: boolean;
}

export interface ConflictView {
  conflictKey: string;
  pageKey: string;
  subject: string;
  predicate: string;
  reason: string;
  claims: Array<{
    claimKey: string;
    text: string;
    sourcePath: string;
    startLine: number;
    endLine: number;
    provider: string;
    object: string;
  }>;
}

export interface PageSummary {
  pageKey: string;
  path: string;
  updatedAt: string;
}

export interface ClaimView {
  claimKey: string;
  pageKey: string;
  text: string;
  sourcePath: string;
  startLine: number;
  endLine: number;
  provider: string;
  status: 'candidate' | 'accepted' | 'rejected';
}

export interface SourceSnippetLineView {
  number: number;
  text: string;
  current: boolean;
}

export interface SourceSnippetView {
  path: string;
  line: number;
  startLine: number;
  endLine: number;
  totalLines: number;
  lines: SourceSnippetLineView[];
}

export function createApi(options: ApiClientOptions) {
  const baseUrl = options.baseUrl ?? '';
  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${options.token}`,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...init.headers,
      },
    });
    // 先按文本读：反向代理或网关可能返回 HTML 错误页，直接 .json() 会抛出
    // 难以辨认的 SyntaxError，最后落到「操作失败，请重试」这句空话上。
    const text = await response.text();
    let body: T & { code?: string; message?: string; hint?: string; details?: Record<string, unknown> };
    try {
      body = JSON.parse(text) as typeof body;
    } catch {
      throw new ApiError(response.status, 'BAD_RESPONSE', '服务返回了无法解析的内容。', {
        hint: '请确认 LintWiki 服务与界面是同一个版本，然后重试。',
      });
    }
    if (!response.ok) {
      throw new ApiError(response.status, body.code ?? 'HTTP_ERROR', body.message ?? '请求失败', {
        ...(body.hint !== undefined ? { hint: body.hint } : {}),
        ...(body.details !== undefined ? { details: body.details } : {}),
      });
    }
    return body;
  }

  return {
    status: () => request<Record<string, unknown>>('/api/status'),
    workspace: () => request<Record<string, unknown>>('/api/workspace'),
    initWorkspace: (body: unknown) => request<Record<string, unknown>>('/api/workspace/init', { method: 'POST', body: JSON.stringify(body) }),
    recovery: () => request<{ reports: Array<Record<string, unknown>> }>('/api/recovery'),
    recover: (runId: string) => request<Record<string, unknown>>(`/api/recovery/${encodeURIComponent(runId)}/recover`, { method: 'POST', body: JSON.stringify({}) }),
    exportStatic: () =>
      request<{ ok: boolean; dir: string; pageCount: number; files: string[] }>('/api/export/static', {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    open: (body: { target: 'wiki' | 'sources' | 'page' | 'source' | 'export'; pageKey?: string; sourcePath?: string; line?: number }) =>
      request<{ ok: boolean; path: string; mode?: 'line' | 'file'; line?: number }>('/api/open', { method: 'POST', body: JSON.stringify(body) }),
    getSourceSnippet: (sourcePath: string, line?: number) =>
      request<SourceSnippetView>(
        `/api/source-snippet?path=${encodeURIComponent(sourcePath)}${line !== undefined ? `&line=${line}` : ''}`,
      ),
    batchAdjudicate: (issueIds: string[], decision: 'accept' | 'mute' | 'defer', note = '') =>
      request<{ ok: boolean; processed: number; skipped: number }>('/api/issues/batch', {
        method: 'POST',
        body: JSON.stringify({ issueIds, decision, note }),
      }),
    undoStatus: () => request<{ available: boolean; snapshotId: string | null; createdAt: string | null; files: string[] }>('/api/undo'),
    undo: () => request<{ ok: boolean; undoneFiles: string[] }>('/api/undo', { method: 'POST', body: JSON.stringify({}) }),
    preview: () => request<{ planId: string; plan: Record<string, unknown> }>('/api/preview', { method: 'POST' }),
    apply: (planId: string, pageKeys?: string[]) => request<Record<string, unknown>>(`/api/plans/${encodeURIComponent(planId)}/apply`, {
      method: 'POST',
      body: JSON.stringify(pageKeys ? { confirm: true, pageKeys } : { confirm: true }),
    }),
    issues: () => request<{ issues: Array<Record<string, unknown>> }>('/api/issues'),
    pages: () => request<{ pages: PageSummary[] }>('/api/pages'),
    graph: () =>
      request<{
        nodes: Array<{ pageKey: string; path: string; inDegree: number; outDegree: number }>;
        edges: Array<{ from: string; to: string }>;
      }>('/api/graph'),
    scan: () => request<{ ok: boolean; scanned: number; added: number; modified: number; deleted: number }>('/api/scan', { method: 'POST' }),
    sourceStatus: () =>
      request<{ ok: boolean; scanned: number; added: number; modified: number; deleted: number; pending: number }>('/api/source-status'),
    loadSample: () => request<{ ok: boolean; created: string[]; skipped: string[] }>('/api/sample', { method: 'POST' }),
    importObsidian: (files: Array<{ relativePath: string; content: string; vaultName?: string }>) =>
      request<{
        ok: boolean;
        imported: number;
        failed: number;
        results: Array<{ file: string; ok: boolean; outputPath?: string; reason?: string }>;
      }>('/api/import/obsidian', { method: 'POST', body: JSON.stringify({ files }) }),
    importPdf: (files: Array<{ name: string; dataBase64: string }>, parser?: 'builtin' | 'mineru') =>
      request<{
        ok: boolean;
        imported: number;
        failed: number;
        results: Array<{ file: string; ok: boolean; outputPath?: string; pages?: number; reason?: string }>;
      }>('/api/import/pdf', { method: 'POST', body: JSON.stringify({ files, ...(parser ? { parser } : {}) }) }),
    page: (pageKey: string) => request<Record<string, unknown>>(`/api/pages/${encodeURIComponent(pageKey)}`),
    adjudicate: (issueId: string, decision: string, note = '') => request<Record<string, unknown>>(`/api/issues/${encodeURIComponent(issueId)}/adjudicate`, {
      method: 'POST',
      body: JSON.stringify({ decision, note }),
    }),
    claims: () => request<ClaimView[]>('/api/claims'),
    conflicts: () => request<{ conflicts: ConflictView[] }>('/api/conflicts'),
    search: (q: string) => request<{ query: string; hits: SearchHit[] }>(`/api/search?q=${encodeURIComponent(q)}`),
    resolveConflict: (conflictKey: string, winnerClaimKey: string) =>
      request<Record<string, unknown>>('/api/conflicts/adjudicate', {
        method: 'POST',
        body: JSON.stringify({ conflictKey, winnerClaimKey }),
      }),
    adjudicateClaim: (claimKey: string, decision: 'accept' | 'reject', note = '') =>
      request<Record<string, unknown>>('/api/claims/adjudicate', {
        method: 'POST',
        body: JSON.stringify({ claimKey, decision, note }),
      }),
  };
}
