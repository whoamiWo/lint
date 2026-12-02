/**
 * 可执行入口。不要从这里静态 import 主程序：
 * ESM 会先加载整棵静态依赖树，node:sqlite 在实验警告过滤安装前就被求值。
 */
import '@lintwiki/core/runtime/silence';

// 让被打包进来的 index.ts 不再误判为直接执行入口。
process.env.LINTWIKI_MAIN_ENTRY = '1';

const io = {
  out: (text: string) => process.stdout.write(text),
  err: (text: string) => process.stderr.write(text),
};

// 帮助与版本不加载 SQLite；输出末尾换行不能带到便携包 manifest 的版本字符串。
const [first, ...rest] = process.argv.slice(2);
if (first === undefined || first === '--help' || first === '-h' || first === '--version' || first === '-v') {
  const { run } = await import('./index.js');
  process.exitCode = run([first, ...rest].filter((arg): arg is string => arg !== undefined), io);
} else {
  try {
    const { runAsync } = await import('./index.js');
    process.exitCode = await runAsync(process.argv.slice(2), io);
  } catch (error) {
    // 动态加载自身失败也必须有诊断，不能只留一个非零退出码。
    io.err(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
}
