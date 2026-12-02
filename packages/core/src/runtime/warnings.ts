/**
 * 只屏蔽已知的实验特性警告（node:sqlite），其他警告照常输出。
 *
 * 为什么不是用 `process.on('warning')`：Node 对 `process.emitWarning` 的默认处理
 * **不会**因为存在监听者而停止打印——监听者只是「额外」收到事件，原始的那行
 * `(node:NNN) ExperimentalWarning: ...` 照样进 stderr。想真正静音只能拦住
 * emitWarning 本身（或加 `--no-warnings` 启动参数，但那会静音一切）。
 *
 * Node 22 的内建 node:sqlite 直接调用 internalBinding 的 emitWarning，
 * 不经过可替换的 `process.emitWarning`；所以再补一个 warning 监听者，
 * 把默认监听器临时移走。这样对外部用户 emitWarning 的既有监听者保持原样。
 *
 * 必须在加载 node:sqlite 之前调用：本模块只在 CLI/serve 入口调用，库代码不改全局状态。
 * 返回一个还原函数，供测试逐例复原。
 */
const SQLITE_EXPERIMENTAL = /SQLite is an experimental feature/i;

let installed = false;
let restore: (() => void) | undefined;

export function silenceKnownWarnings(): () => void {
  if (installed && restore) return restore;

  const original = process.emitWarning;
  const originalListeners = process.listeners('warning');
  const warningListener = (warning: Error): void => {
    if (SQLITE_EXPERIMENTAL.test(warning.message)) return;
    process.stderr.write(`${warning.name}: ${warning.message}\n`);
  };
  for (const listener of originalListeners) process.removeListener('warning', listener);
  process.on('warning', warningListener);
  const patched = function emitWarning(
    this: NodeJS.Process,
    warning: string | Error,
    ...args: unknown[]
  ): void {
    const message = typeof warning === 'string' ? warning : warning.message;
    if (SQLITE_EXPERIMENTAL.test(message)) return;
    (original as (...input: unknown[]) => void).apply(this, [warning, ...args]);
  } as typeof process.emitWarning;

  process.emitWarning = patched;
  installed = true;
  const undo = (): void => {
    if (process.emitWarning === patched) process.emitWarning = original;
    process.removeListener('warning', warningListener);
    for (const listener of originalListeners) process.on('warning', listener);
    installed = false;
    restore = undefined;
  };
  restore = undo;
  return undo;
}
