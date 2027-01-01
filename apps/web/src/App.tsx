import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, createApi, type ClaimView, type ConflictView, type PageSummary } from './api';
import { ClaimPanel } from './components/ClaimPanel';
import { ConflictPanel } from './components/ConflictPanel';
import { SearchPanel } from './components/SearchPanel';
import { AdjudicationPanel } from './components/AdjudicationPanel';
import { SetupWizard, type SetupPayload } from './components/SetupWizard';
import { RecoveryPanel, type RecoveryReportView } from './components/RecoveryPanel';
import { IssueList, type IssueView } from './components/IssueList';
import { PageList } from './components/PageList';
import { showEmptyWorkspaceGuide } from './page-nav';
import { describeScanResult } from './source-status';
import { sameSourceChanges, SOURCE_WATCH_INTERVAL_MS, type SourceChanges } from './source-watch';
import { SourceChangeBanner } from './components/SourceChangeBanner';
import { SourceSnippetDrawer, type SourceSnippetState } from './components/SourceSnippetDrawer';
import { PageDetail, type LinkGraphView, type PageView } from './components/PageDetail';
import { PlanReview, type PlanView } from './components/PlanReview';
import { StatusBar, type StatusSummary } from './components/StatusBar';
import { RecentOperations } from './components/RecentOperations';
import { applyTheme, nextTheme, resolveInitialTheme, type ThemeMode } from './theme';
import { loadOverview, overviewNotice } from './overview';
import { applyOutcomeNotice } from './plan-view';
import { describeFailure } from './error-phase';
import { DiagnosticsPanel } from './components/DiagnosticsPanel';
import { pruneSelection, shouldHandleIssueKey, stepActiveIndex, toggleIssueSelection, type BatchDecision } from './issue-batch';

type Phase =
  | { kind: 'idle' }
  | { kind: 'busy'; what: string }
  | { kind: 'error'; message: string; hint?: string; detail?: string };

export function App() {
  const initialToken = typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('token') ?? '';
  const [token, setToken] = useState(initialToken);
  const [connected, setConnected] = useState(initialToken.length > 0);
  const [status, setStatus] = useState<StatusSummary>({});
  const [plan, setPlan] = useState<(PlanView & { id: string }) | null>(null);
  const [issues, setIssues] = useState<IssueView[]>([]);
  const [claims, setClaims] = useState<ClaimView[]>([]);
  const [conflicts, setConflicts] = useState<ConflictView[]>([]);
  const [recovery, setRecovery] = useState<RecoveryReportView[]>([]);
  const [selectedIssue, setSelectedIssue] = useState<IssueView | null>(null);
  const [page, setPage] = useState<PageView | null>(null);
  const [pages, setPages] = useState<PageSummary[]>([]);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [activeIssueIndex, setActiveIssueIndex] = useState(-1);
  const [undoAvailable, setUndoAvailable] = useState(false);
  const [sourceChanges, setSourceChanges] = useState<SourceChanges | null>(null);
  const [sourceSnippet, setSourceSnippet] = useState<SourceSnippetState | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | undefined>();
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      return resolveInitialTheme(window.localStorage, window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false);
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    try {
      applyTheme(theme, document.documentElement, window.localStorage);
    } catch {
      applyTheme(theme);
    }
  }, [theme]);
  const sourceSnippetRequest = useRef(0);

  const api = useMemo(() => createApi({ token }), [token]);
  const knownPageKeys = useMemo(() => pages.map((item) => item.pageKey), [pages]);

  useEffect(() => {
    // token 只从一次性启动 URL 读取，随后立即清除地址栏，不写 localStorage。
    if (initialToken.length > 0 && typeof window !== 'undefined' && window.location.search.includes('token=')) {
      window.history.replaceState({}, document.title, window.location.pathname + window.location.hash);
    }
  }, [initialToken]);

  // 口令失效（服务重启过一次性的口令）时回到输入页：否则界面只是一直报错，
  // 用户既不知道该重新输入口令，也没有输入框。
  const handleFailure = useCallback((error: unknown) => {
    if (error instanceof ApiError && error.status === 401) setConnected(false);
    setPhase({ kind: 'error', ...describeFailure(error) });
  }, []);

  const refresh = useCallback(async (operationNotice: string | null = null) => {
    // 初始化向导阶段只拉 status：其余接口处于未初始化拒绝态，
    // 并行拉取会让整批失败，连「需要初始化」这个事实一起丢掉。
    const bundle = await loadOverview(api);
    setStatus(bundle.status as StatusSummary);
    if (bundle.needsInit) {
      setIssues([]);
      setClaims([]);
      setConflicts([]);
      setRecovery([]);
      setPages([]);
      setUndoAvailable(false);
      setSourceChanges(null);
      return;
    }
    const openIssues = (bundle.issues as unknown as IssueView[]).filter((issue) => issue.status === 'open');
    setIssues(openIssues);
    setSelectedIds((current) => pruneSelection(current, openIssues.map((issue) => issue.id)));
    void api.undoStatus().then((info) => setUndoAvailable(info.available)).catch(() => undefined);
    setClaims(bundle.claims as ClaimView[]);
    setConflicts(bundle.conflicts as ConflictView[]);
    setRecovery(bundle.recovery as unknown as RecoveryReportView[]);
    setPages(bundle.pages);
    void api.sourceStatus().then((result) => {
      const next = { added: result.added, modified: result.modified, deleted: result.deleted };
      setSourceChanges((previous) => (sameSourceChanges(previous, next) ? previous : next));
    }).catch(() => undefined);
    // 单个区块拉取失败时只提示那一块，其他区块照常展示。
    setNotice(overviewNotice(bundle.sectionErrors, operationNotice));
  }, [api]);

  useEffect(() => {
    if (!connected) return;
    void refresh().catch(handleFailure);
  }, [connected, refresh, handleFailure]);

  // 自动发现来源变更：定时只读检查 sources 目录，并在窗口重新获得焦点时立刻检查。
  // 只更新提示条，绝不自动预览或写入；页面隐藏时暂停，避免后台空转。
  useEffect(() => {
    if (!connected || status.needsInit !== false) return;
    let cancelled = false;
    const poll = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void api.sourceStatus().then((result) => {
        if (cancelled) return;
        const next = { added: result.added, modified: result.modified, deleted: result.deleted };
        setSourceChanges((previous) => (sameSourceChanges(previous, next) ? previous : next));
      }).catch((error: unknown) => {
        if (!cancelled && error instanceof ApiError && error.status === 401) handleFailure(error);
      });
    };
    const timer = window.setInterval(poll, SOURCE_WATCH_INTERVAL_MS);
    window.addEventListener('focus', poll);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', poll);
    };
  }, [api, connected, status.needsInit, handleFailure]);

  async function guard(what: string, work: () => Promise<void>) {
    setPhase({ kind: 'busy', what });
    try {
      await work();
      setPhase({ kind: 'idle' });
    } catch (error) {
      handleFailure(error);
    }
  }

  async function previewChanges() {
    const result = await api.preview();
    setPlan({ id: result.planId, ...(result.plan as unknown as PlanView) });
  }

  // 打开来源片段抽屉后按 Esc 也能关闭（由 SourceSnippetDrawer 自己监听 keydown），打开页面时顺手收起抽屉。
  const closeSourceSnippet = useCallback(() => setSourceSnippet(null), []);

  /** 打开页面（搜索结果、问题列表）时清掉另一侧详情：两者共用右栏，残留会把新内容挡住。 */
  const [linkGraph, setLinkGraph] = useState<LinkGraphView | null>(null);
  const pageRequest = useRef(0);

  async function openPage(pageKey: string) {
    const requestId = pageRequest.current + 1;
    pageRequest.current = requestId;
    setSelectedIssue(null);
    setSourceSnippet(null);
    const detail = await api.page(pageKey) as unknown;
    if (pageRequest.current !== requestId) return;
    setPage(detail as PageView);
    // 图谱只在缺失时拉取；快速连续切换页面时只采用最后一次请求的页面，不覆盖新选择。
    if (linkGraph === null) {
      const graph = await api.graph().catch(() => null);
      if (pageRequest.current !== requestId) return;
      if (graph) setLinkGraph(graph);
    }
  }

  /** 界面内查看来源片段；连续点击时只采用最后一次请求的结果。 */
  async function openSourceSnippet(sourcePath: string, line?: number) {
    const requestId = sourceSnippetRequest.current + 1;
    sourceSnippetRequest.current = requestId;
    const base = { sourcePath, ...(line !== undefined ? { line } : {}) };
    setSourceSnippet({ ...base, loading: true });
    try {
      const snippet = await api.getSourceSnippet(sourcePath, line);
      if (sourceSnippetRequest.current !== requestId) return;
      setSourceSnippet({ ...base, loading: false, snippet });
    } catch (error) {
      if (sourceSnippetRequest.current !== requestId) return;
      setSourceSnippet({ ...base, loading: false, error: describeFailure(error).message });
    }
  }

  /** 抽屉里的「用系统编辑器打开」：仍走原有 /api/open，并保留定位行号的提示。 */
  function openSourceExternally() {
    if (!sourceSnippet) return;
    const { sourcePath, line } = sourceSnippet;
    void guard('打开来源文件', async () => {
      setSourceSnippet((current) => (current ? { ...current, opening: true } : current));
      try {
        const result = await api.open({
          target: 'source',
          sourcePath,
          ...(line !== undefined ? { line } : {}),
        });
        setNotice(
          result.mode === 'line' && line
            ? `已在编辑器中定位到 ${sourcePath}:${line}（若窗口未自动置顶，请检查任务栏）。`
            : `已用默认程序打开 ${sourcePath}，请手动跳转到第 ${line ?? 1} 行（设置环境变量 LINTWIKI_EDITOR=code 可自动定位行号）。`,
        );
      } finally {
        setSourceSnippet((current) => (current ? { ...current, opening: false } : current));
      }
    });
  }

  /** 一键示例：写入示例 Markdown（不覆盖已有同名文件），随后刷新并给出下一步提示。 */
  async function loadSample() {
    const result = await api.loadSample();
    const created = result.created.length;
    const skipped = result.skipped.length;
    const message = created > 0
      ? `已加入 ${created} 篇示例 Markdown${skipped > 0 ? `（另有 ${skipped} 篇同名文件已保留未动）` : ''}。接下来点「预览变更」查看会生成哪些页面，再点「应用变更」。`
      : '示例文件已经在来源目录里了。点击「预览变更」查看会生成哪些页面。';
    setPlan(null);
    await refresh(message);
  }

  const pdfInputRef = useRef<HTMLInputElement>(null);

  /** 检查来源目录变化（只读扫描，不覆盖修改哈希），有更新时提示去预览编译。 */
  async function scanSources() {
    const result = await api.scan();
    await refresh(describeScanResult(result));
  }

  /** 导入 PDF：转为 sources/imported/*.md（不直接生成 Wiki），随后用户照常预览并应用。 */
  const mineruPdfInputRef = useRef<HTMLInputElement>(null);
  const obsidianInputRef = useRef<HTMLInputElement | null>(null);

  /**
   * 导入 Obsidian Vault：通过浏览器目录选择器读取用户选中的文件夹中的 .md 文件（只读），
   * 复制清洗后的内容到 sources/imported/obsidian/，原 Vault 完全不被修改。
   */
  async function importObsidianFolder(files: FileList | null) {
    if (!files || files.length === 0) return;
    const markdownFiles = Array.from(files).filter(
      (file) => file.name.toLowerCase().endsWith('.md') && !file.webkitRelativePath.split('/').includes('.obsidian') && !file.webkitRelativePath.split('/').includes('.trash'),
    );
    if (markdownFiles.length === 0) {
      await refresh('所选目录中没有可导入的 Markdown（.md）文件。');
      return;
    }
    // 分批发送（服务端每批上限 50 个），兼容文件夹相对路径
    const allResults: Array<{ file: string; ok: boolean; outputPath?: string; reason?: string }> = [];
    for (let offset = 0; offset < markdownFiles.length; offset += 50) {
      const batch = markdownFiles.slice(offset, offset + 50);
      const payload: Array<{ relativePath: string; content: string; vaultName?: string }> = [];
      for (const file of batch) {
        const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
        // 去掉用户本地顶层文件夹名，保留 Vault 内的目录层级用于冲突判断与展示
        const parts = rel.split('/');
        const innerRel = parts.length > 1 ? parts.slice(1).join('/') : rel;
        payload.push({ relativePath: innerRel, content: await file.text(), ...(parts.length > 1 ? { vaultName: parts[0] } : {}) });
      }
      const result = await api.importObsidian(payload);
      allResults.push(...result.results);
    }
    const okItems = allResults.filter((item) => item.ok);
    const failedItems = allResults.filter((item) => !item.ok);
    const summary = [
      `已从 Obsidian 目录导入 ${okItems.length} 个 Markdown 到 sources/imported/obsidian/（原目录未改动）。`,
      failedItems.length > 0 ? `跳过 ${failedItems.length} 个：${failedItems.slice(0, 3).map((item) => `${item.file}（${item.reason}）`).join('；')}` : '',
      okItems.length > 0 ? '可点击「预览变更 → 应用变更」把笔记编译进 Wiki。' : '',
    ].filter(Boolean).join(' ');
    setPlan(null);
    await refresh(summary);
  }
  async function importPdfFiles(files: FileList | null, parser: 'builtin' | 'mineru' = 'builtin') {
    if (!files || files.length === 0) return;
    const payload: Array<{ name: string; dataBase64: string }> = [];
    for (const file of Array.from(files)) {
      const buffer = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      for (let offset = 0; offset < buffer.length; offset += 0x8000) {
        binary += String.fromCharCode(...buffer.subarray(offset, offset + 0x8000));
      }
      payload.push({ name: file.name, dataBase64: btoa(binary) });
    }
    const result = await api.importPdf(payload, parser);
    const lines = result.results.map((item) => item.ok
      ? `已导入 ${item.file}${item.pages ? `（${item.pages} 页）` : '（MinerU）'} → ${item.outputPath}`
      : `${item.file} 未导入：${item.reason ?? '未知原因'}`);
    setPlan(null);
    await refresh(`${parser === 'mineru' ? '[MinerU] ' : ''}${lines.join('；')}`);
  }

  /** 应用当前计划；apply 的 200 不等于全部完成，返回值必须被解读成提示。 */
  async function applyPlan(planId: string, pageKeys?: string[]) {
    const result = (await api.apply(planId, pageKeys)) as Parameters<typeof applyOutcomeNotice>[0];
    setPlan(null);
    // 写入后链接关系可能已变化，下次打开页面时重新拉取图谱。
    setLinkGraph(null);
    const partialNote = applyOutcomeNotice(result);
    const defaultNote = pageKeys && pageKeys.length > 0
      ? `已应用勾选的 ${pageKeys.length} 个页面，其余页面留待下次预览。若误改，可点上方「撤销上次应用」回退本次写入。`
      : '变更已应用。若误改，可点上方「撤销上次应用」回退本次写入。';
    await refresh(partialNote ?? defaultNote);
  }

  /** 批量处理选中的待办（accept / mute / defer），完成后清理已不在 open 列表的选择。 */
  async function batchDecide(decision: BatchDecision) {
    if (selectedIds.length === 0) return;
    const result = await api.batchAdjudicate(selectedIds, decision);
    setSelectedIds([]);
    await refresh(`已批量处理 ${result.processed} 条问题${result.skipped > 0 ? `（跳过 ${result.skipped} 条已处理项）` : ''}。`);
  }

  /** 撤销最近一次应用；应用后若手改过页面，服务端会拒绝并在界面显示具体原因与文件列表。 */
  async function undoLast() {
    const result = await api.undo();
    setPlan(null);
    setLinkGraph(null);
    await refresh(`已撤销上一次应用，回退了 ${result.undoneFiles.length} 个页面。`);
  }

  // 问题列表键盘流：j/↓ 下一条、k/↑ 上一条、x 勾选、Enter 打开裁决详情。
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!shouldHandleIssueKey({
        key: event.key,
        targetTag: (event.target as HTMLElement | null)?.tagName,
        targetEditable: (event.target as HTMLElement | null)?.isContentEditable,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
      })) return;
      if (issues.length === 0) return;
      if (event.key === 'j' || event.key === 'ArrowDown' || event.key === 'k' || event.key === 'ArrowUp') {
        event.preventDefault();
        setActiveIssueIndex((current) => stepActiveIndex(current, issues.length, event.key === 'j' || event.key === 'ArrowDown' ? 1 : -1));
      } else if (event.key === 'x' && activeIssueIndex >= 0 && issues[activeIssueIndex]) {
        event.preventDefault();
        setSelectedIds((current) => toggleIssueSelection(current, issues[activeIssueIndex]!.id));
      } else if (event.key === 'Enter' && activeIssueIndex >= 0 && issues[activeIssueIndex]) {
        event.preventDefault();
        setPage(null);
        setSelectedIssue(issues[activeIssueIndex]!);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [issues, activeIssueIndex]);

  async function initialize(payload: SetupPayload) {
    await api.initWorkspace(payload);
    setStatus((await api.status()) as StatusSummary);
    await refresh();
  }

  if (!connected) {
    return (
      <main className="mx-auto max-w-md p-8">
        <h1 className="text-2xl font-semibold">LintWiki</h1>
        <p className="mt-2 text-sm text-slate-600">输入启动时给出的访问口令，连接到本地工作区。</p>
        <input
          className="mt-4 w-full rounded border border-slate-300 px-3 py-2 text-sm"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          placeholder="访问口令"
        />
        <button
          type="button"
          className="mt-3 w-full rounded bg-slate-900 px-3 py-2 text-sm text-white disabled:opacity-40"
          disabled={token.trim().length === 0}
          onClick={() => setConnected(true)}
        >
          连接
        </button>
        {phase.kind === 'error' && <p className="mt-3 text-sm text-red-700">{phase.message}</p>}
      </main>
    );
  }

  if (status.needsInit) {
    return (
      <SetupWizard
        onSubmit={initialize}
        onComplete={() => void refresh()}
      />
    );
  }

  return (
    <main className="mx-auto max-w-5xl space-y-4 p-6">
      <SearchPanel
        busy={phase.kind === 'busy'}
        onSearch={async (query) => (await api.search(query)).hits}
        onOpen={(pageKey) => void guard('打开页面', () => openPage(pageKey))}
      />

      <StatusBar
        status={status}
        onRefresh={() => void guard('刷新', refresh)}
        onOpenWiki={() => void guard('打开 Wiki', async () => { await api.open({ target: 'wiki' }); })}
        theme={theme}
        onToggleTheme={() => setTheme((current) => nextTheme(current))}
        exporting={exporting}
        exportNotice={exportNotice}
        onExportStatic={() => void guard('导出静态站点', async () => {
          setExporting(true);
          try {
            const result = await api.exportStatic();
            setExportNotice(
              result.pageCount === 0
                ? '已生成空站点目录（还没有 Wiki 页面）。'
                : `已导出 ${result.pageCount} 个页面到 export/index.html，可双击离线打开。`,
            );
          } finally {
            setExporting(false);
          }
        })}
        onOpenExport={() => void guard('打开导出目录', async () => { await api.open({ target: 'export' }); })}
      />

      {!status.needsInit && (
        <RecentOperations
          runs={status.recentRuns}
          onOpenPage={(pageKey) => void guard('打开页面', () => openPage(pageKey))}
        />
      )}

      {sourceChanges && (
        <SourceChangeBanner
          changes={sourceChanges}
          busy={phase.kind === 'busy'}
          onPreview={() => void guard('预览变更', previewChanges)}
        />
      )}

      {notice && (
        <div className="rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          {notice}
        </div>
      )}

      {phase.kind === 'error' && (
        <div className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {phase.message}
          {phase.hint ? <p className="mt-1 text-xs">{phase.hint}</p> : null}
          {phase.detail ? (
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <p className="break-all text-xs font-mono text-red-700">{phase.detail}</p>
              <button
                type="button"
                className="rounded border border-red-300 bg-white px-2 py-0.5 text-xs text-red-800 hover:bg-red-100"
                onClick={() => {
                  const text = phase.detail ?? '';
                  if (!navigator.clipboard) {
                    setNotice(`请手动选中复制上面的路径（可按 Win+R 粘贴打开）：${text}`);
                    return;
                  }
                  void navigator.clipboard.writeText(text)
                    .then(() => setNotice(`已复制路径：${text}（可按 Win+R 粘贴打开）`))
                    .catch(() => setNotice(`自动复制失败，请手动选中复制：${text}`));
                }}
              >
                复制路径
              </button>
            </div>
          ) : null}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          className="rounded border border-slate-300 px-3 py-1.5"
          disabled={phase.kind === 'busy'}
          onClick={() => void guard('预览变更', previewChanges)}
        >
          预览变更
        </button>
        <button
          type="button"
          className="rounded border border-slate-300 px-3 py-1.5"
          disabled={phase.kind === 'busy'}
          onClick={() => void guard('检查来源', scanSources)}
        >
          检查来源
        </button>
        <input
          ref={pdfInputRef}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          className="hidden"
          onChange={(event) => {
            const selected = event.target.files;
            void guard('导入 PDF', () => importPdfFiles(selected));
            event.target.value = '';
          }}
        />
        <button
          type="button"
          className="rounded border border-slate-300 px-3 py-1.5"
          disabled={phase.kind === 'busy'}
          title="把带文字层的 PDF 转成 Markdown 放进来源目录（扫描件需先 OCR）"
          onClick={() => pdfInputRef.current?.click()}
        >
          导入 PDF
        </button>
        <input
          ref={mineruPdfInputRef}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          className="hidden"
          onChange={(event) => {
            const selected = event.target.files;
            void guard('MinerU 深度导入', () => importPdfFiles(selected, 'mineru'));
            event.target.value = '';
          }}
        />
        <button
          type="button"
          className="rounded border border-slate-300 px-3 py-1.5"
          disabled={phase.kind === 'busy'}
          title="调用本机已安装的 MinerU CLI（可选外部工具，需自行安装，耗时较长）解析扫描件与复杂排版 PDF"
          onClick={() => mineruPdfInputRef.current?.click()}
        >
          MinerU 深度导入
        </button>
        <input
          ref={(node) => {
            obsidianInputRef.current = node;
            if (node) node.setAttribute('webkitdirectory', '');
          }}
          type="file"
          multiple
          className="hidden"
          onChange={(event) => {
            const selected = event.target.files;
            void guard('导入 Obsidian 目录', () => importObsidianFolder(selected));
            event.target.value = '';
          }}
        />
        <button
          type="button"
          className="rounded border border-slate-300 px-3 py-1.5"
          disabled={phase.kind === 'busy'}
          title="选择本地 Obsidian Vault 目录，把其中的 Markdown 复制导入到来源目录（只读原目录，不会修改你的笔记）"
          onClick={() => obsidianInputRef.current?.click()}
        >
          导入 Obsidian 目录
        </button>
        <button
          type="button"
          className="rounded border border-slate-300 px-3 py-1.5"
          disabled={phase.kind === 'busy' || !plan}
          title="直接应用当前预览中的全部变更；如需逐页挑选，请用下方「将要做出的变更」列表里的勾选框与按钮"
          onClick={() => plan && void guard('应用变更', () => applyPlan(plan.id))}
        >
          应用变更
        </button>
        <button
          type="button"
          className="rounded border border-slate-300 px-3 py-1.5 disabled:opacity-40"
          disabled={phase.kind === 'busy' || !undoAvailable}
          title="只回退上一次应用改动的页面；若应用后手动改过这些页面则不会执行"
          onClick={() => void guard('撤销上次应用', undoLast)}
        >
          撤销上次应用
        </button>
        {phase.kind === 'busy' && <span className="text-slate-500">{phase.what}…</span>}
      </div>

      {recovery.length > 0 && (
        <RecoveryPanel
          reports={recovery}
          busy={phase.kind === 'busy'}
          onRecover={(runId) => void guard('恢复索引', async () => {
            await api.recover(runId);
            await refresh();
          })}
        />
      )}

      {showEmptyWorkspaceGuide(status.totals, pages.length) && (
        <section className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-4 text-sm text-slate-800">
          <h2 className="font-semibold">第一次用？3 分钟看懂它怎么工作</h2>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs text-slate-700">
            <li>把 Markdown 笔记放进来源目录（每篇以标题和列表要点书写）。</li>
            <li>点「预览变更」查看会新建或更新哪些 Wiki 页面，确认无误后点「应用变更」。</li>
            <li>点「检查来源」可随时发现新笔记或修改；左侧「页面」可直接点开浏览。</li>
          </ol>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              className="rounded bg-emerald-700 px-3 py-1.5 text-white disabled:opacity-40"
              disabled={phase.kind === 'busy'}
              onClick={() => void guard('载入示例', loadSample)}
            >
              一键载入示例 Markdown
            </button>
            <button
              type="button"
              className="rounded border border-emerald-700 px-3 py-1.5 text-emerald-900 disabled:opacity-40"
              disabled={phase.kind === 'busy'}
              onClick={() => void guard('打开来源目录', async () => { await api.open({ target: 'sources' }); })}
            >
              打开来源目录放自己的笔记
            </button>
          </div>
        </section>
      )}

      {plan && (
        <PlanReview
          plan={plan}
          busy={phase.kind === 'busy'}
          onApply={(pageKeys) => void guard('应用变更', () => applyPlan(plan.id, pageKeys))}
        />
      )}

      <ConflictPanel
        conflicts={conflicts}
        busy={phase.kind === 'busy'}
        onResolve={(conflictKey, winnerClaimKey) =>
          void guard('裁决矛盾结论', async () => {
            await api.resolveConflict(conflictKey, winnerClaimKey);
            await refresh();
          })
        }
      />

      <ClaimPanel
        claims={claims}
        busy={phase.kind === 'busy'}
        onDecide={(claimKey, decision) =>
          void guard(decision === 'accept' ? '接受候选结论' : '驳回候选结论', async () => {
            await api.adjudicateClaim(claimKey, decision);
            await refresh();
          })
        }
      />

      <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <div className="space-y-4">
          <PageList
            pages={pages}
            activePageKey={page?.pageKey}
            onSelect={(pageKey) => void guard('打开页面', () => openPage(pageKey))}
          />
          <IssueList
            issues={issues}
            selectedIds={selectedIds}
            onToggle={(id) => setSelectedIds((current) => toggleIssueSelection(current, id))}
            onToggleAll={(checked) => setSelectedIds(checked ? issues.map((issue) => issue.id) : [])}
            onBatch={(decision) => void guard('批量处理', () => batchDecide(decision))}
            activeIndex={activeIssueIndex}
            busy={phase.kind === 'busy'}
            onSelect={(issue) => {
              setPage(null);
              setSelectedIssue(issue);
            }}
          />
        </div>

        {selectedIssue ? (
          <AdjudicationPanel
            // 换一条问题时必须重置草稿：否则上一条的备注/选择会带到下一条上。
            key={selectedIssue.id}
            issue={selectedIssue}
            busy={phase.kind === 'busy'}
            onClose={() => setSelectedIssue(null)}
            onSubmit={(decision, note) =>
              void guard('保存处理结果', async () => {
                await api.adjudicate(selectedIssue.id, decision, note);
                setSelectedIds((current) => current.filter((id) => id !== selectedIssue.id));
                setSelectedIssue(null);
                await refresh();
              })
            }
          />
        ) : page ? (
          <PageDetail
            page={page}
            graph={linkGraph}
            knownPageKeys={knownPageKeys}
            onOpenPage={(key) => void guard('打开关联页面', () => openPage(key))}
            onClose={() => setPage(null)}
            onOpenSources={() => void guard('打开来源目录', async () => { await api.open({ target: 'sources' }); })}
            onOpenSource={(sourcePath, line) => void openSourceSnippet(sourcePath, line)}
          />
        ) : (
          <section className="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-500">
            从左侧页面列表点开一篇 Wiki，用上方搜索框查找，或点击左侧问题处理待办事项。
          </section>
        )}
      </div>

      <DiagnosticsPanel
        status={status as Record<string, unknown>}
        undoAvailable={undoAvailable}
        recoveryCount={recovery.length}
      />

      {sourceSnippet && (
        <SourceSnippetDrawer
          state={sourceSnippet}
          onClose={closeSourceSnippet}
          onOpenExternal={openSourceExternally}
        />
      )}
    </main>
  );
}
