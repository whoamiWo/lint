/**
 * 只屏蔽已知的实验特性警告（node:sqlite），其他警告照常输出。
 * 仅在 CLI/serve 入口调用，库代码不修改全局状态。
 */
export function silenceKnownWarnings(): void {
  const original = process.listeners('warning');
  for (const listener of original) process.removeListener('warning', listener);

  process.on('warning', (warning: Error) => {
    const isSqliteExperimental =
      warning.name === 'ExperimentalWarning' && /SQLite/i.test(warning.message);
    if (isSqliteExperimental) return;
    process.stderr.write(`${warning.name}: ${warning.message}\n`);
  });
}
