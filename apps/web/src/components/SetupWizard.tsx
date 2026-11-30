import { useState } from 'react';

export interface SetupPayload {
  sources: string;
  wiki: string;
  pageMapping: { strategy: string };
}

export function SetupWizard({
  onSubmit,
  onComplete,
}: {
  onSubmit: (payload: SetupPayload) => Promise<void>;
  onComplete: () => void;
}) {
  const [sources, setSources] = useState('sources');
  const [wiki, setWiki] = useState('wiki');
  const [strategy, setStrategy] = useState('frontmatter');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError('');
    try {
      await onSubmit({ sources, wiki, pageMapping: { strategy } });
      onComplete();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '初始化失败。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-lg p-8">
      <h1 className="text-2xl font-semibold">开始使用 LintWiki</h1>
      <p className="mt-2 text-sm text-slate-600">
        先选择两个目录。LintWiki 只会在当前工作区内创建它们，不会覆盖已有配置。
      </p>
      <div className="mt-6 space-y-4 rounded-lg border border-slate-200 p-4">
        <label className="block text-sm">
          Markdown 来源目录
          <input className="mt-1 w-full rounded border px-3 py-2" value={sources} onChange={(event) => setSources(event.target.value)} />
        </label>
        <label className="block text-sm">
          Wiki 输出目录
          <input className="mt-1 w-full rounded border px-3 py-2" value={wiki} onChange={(event) => setWiki(event.target.value)} />
        </label>
        <label className="block text-sm">
          页面映射
          <select className="mt-1 w-full rounded border px-3 py-2" value={strategy} onChange={(event) => setStrategy(event.target.value)}>
            <option value="frontmatter">读取 frontmatter 的 wiki_page</option>
            <option value="directory">按目录结构推导</option>
            <option value="explicit">使用显式映射表</option>
          </select>
        </label>
        {error && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{error}</p>}
        <button type="button" className="w-full rounded bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-40" disabled={busy} onClick={() => void submit()}>
          {busy ? '创建中…' : '创建工作区并开始'}
        </button>
      </div>
    </main>
  );
}
