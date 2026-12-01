import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError, createApi, type ClaimView, type ConflictView } from './api';
import { ClaimPanel } from './components/ClaimPanel';
import { ConflictPanel } from './components/ConflictPanel';
import { SearchPanel } from './components/SearchPanel';
import { AdjudicationPanel } from './components/AdjudicationPanel';
import { SetupWizard, type SetupPayload } from './components/SetupWizard';
import { RecoveryPanel, type RecoveryReportView } from './components/RecoveryPanel';
import { IssueList, type IssueView } from './components/IssueList';
import { PageDetail, type PageView } from './components/PageDetail';
import { PlanReview, type PlanView } from './components/PlanReview';
import { StatusBar, type StatusSummary } from './components/StatusBar';
import { loadOverview } from './overview';

type Phase =
  | { kind: 'idle' }
  | { kind: 'busy'; what: string }
  | { kind: 'error'; message: string; hint?: string; detail?: string };

/** 错误细节里的路径可直接贴给用户，界面不用猜。 */
function detailPath(details: Record<string, unknown> | undefined): string | undefined {
  const path = details?.path;
  return typeof path === 'string' && path.length > 0 ? path : undefined;
}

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
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });

  const api = useMemo(() => createApi({ token }), [token]);

  useEffect(() => {
    // token 只从一次性启动 URL 读取，随后立即清除地址栏，不写 localStorage。
    if (initialToken.length > 0 && typeof window !== 'undefined' && window.location.search.includes('token=')) {
      window.history.replaceState({}, document.title, window.location.pathname + window.location.hash);
    }
  }, [initialToken]);

  const refresh = useCallback(async () => {
    // 初始化向导阶段只拉 status：其余接口处于未初始化拒绝态，
    // 并行拉取会让整批失败，连「需要初始化」这个事实一起丢掉。
    const bundle = await loadOverview(api);
    setStatus(bundle.status as StatusSummary);
    if (bundle.needsInit) {
      setIssues([]);
      setClaims([]);
      setConflicts([]);
      setRecovery([]);
      return;
    }
    setIssues((bundle.issues as unknown as IssueView[]).filter((issue) => issue.status === 'open'));
    setClaims(bundle.claims as ClaimView[]);
    setConflicts(bundle.conflicts as ConflictView[]);
    setRecovery(bundle.recovery as unknown as RecoveryReportView[]);
  }, [api]);

  useEffect(() => {
    if (!connected) return;
    void refresh().catch((error: unknown) => {
      if (error instanceof ApiError) {
        setPhase({ kind: 'error', message: error.message, ...(error.hint ? { hint: error.hint } : {}), ...(detailPath(error.details) ? { detail: detailPath(error.details) } : {}) });
      }
    });
  }, [connected, refresh]);

  async function guard(what: string, work: () => Promise<void>) {
    setPhase({ kind: 'busy', what });
    try {
      await work();
      setPhase({ kind: 'idle' });
    } catch (error) {
      if (error instanceof ApiError) {
        setPhase({
          kind: 'error',
          message: error.message,
          ...(error.code === 'PLAN_STALE' ? { hint: '请重新预览变更后再应用。' } : error.hint ? { hint: error.hint } : {}),
          ...(detailPath(error.details) ? { detail: detailPath(error.details) } : {}),
        });
      } else {
        setPhase({ kind: 'error', message: '操作失败，请重试。' });
      }
    }
  }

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
        onOpen={(pageKey) => void guard('打开页面', async () => setPage((await api.page(pageKey)) as unknown as PageView))}
      />

      <StatusBar
        status={status}
        onRefresh={() => void guard('刷新', refresh)}
        onOpenWiki={() => void guard('打开 Wiki', async () => { await api.open({ target: 'wiki' }); })}
      />

      {phase.kind === 'error' && (
        <div className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {phase.message}
          {phase.hint ? <p className="mt-1 text-xs">{phase.hint}</p> : null}
          {phase.detail ? (
            <p className="mt-1 break-all text-xs font-mono text-red-700">{phase.detail}</p>
          ) : null}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          className="rounded border border-slate-300 px-3 py-1.5"
          disabled={phase.kind === 'busy'}
          onClick={() =>
            void guard('预览变更', async () => {
              const result = await api.preview();
              setPlan({ id: result.planId, ...(result.plan as unknown as PlanView) });
            })
          }
        >
          预览变更
        </button>
        <button
          type="button"
          className="rounded border border-slate-300 px-3 py-1.5"
          disabled={phase.kind === 'busy' || !plan}
          onClick={() =>
            plan &&
            void guard('应用变更', async () => {
              await api.apply(plan.id);
              setPlan(null);
              await refresh();
            })
          }
        >
          应用变更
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

      {plan && (
        <PlanReview
          plan={plan}
          busy={phase.kind === 'busy'}
          onApply={() =>
            void guard('应用变更', async () => {
              await api.apply(plan.id);
              setPlan(null);
              await refresh();
            })
          }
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
        onDecide={(claimKey, decision) =>
          void guard(decision === 'accept' ? '接受候选结论' : '驳回候选结论', async () => {
            await api.adjudicateClaim(claimKey, decision);
            await refresh();
          })
        }
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <IssueList
          issues={issues}
          onSelect={(issue) => {
            setSelectedIssue(issue);
            void guard('打开页面', async () => {
              const body = await api.page(issue.pageKey);
              setPage(body as unknown as PageView);
            });
          }}
        />

        {selectedIssue ? (
          <AdjudicationPanel
            issue={selectedIssue}
            busy={phase.kind === 'busy'}
            onClose={() => setSelectedIssue(null)}
            onSubmit={(decision, note) =>
              void guard('保存处理结果', async () => {
                await api.adjudicate(selectedIssue.id, decision, note);
                setSelectedIssue(null);
                await refresh();
              })
            }
          />
        ) : page ? (
          <PageDetail
            page={page}
            onClose={() => setPage(null)}
            onOpenSources={() => void guard('打开来源目录', async () => { await api.open({ target: 'sources' }); })}
          />
        ) : (
          <section className="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-500">
            用上方搜索框查找页面，或从左侧问题列表进入。
          </section>
        )}
      </div>
    </main>
  );
}
