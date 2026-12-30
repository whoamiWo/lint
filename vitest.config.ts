import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const coreSrc = fileURLToPath(new URL('./packages/core/src/index.ts', import.meta.url));
const coreRoot = fileURLToPath(new URL('./packages/core/src', import.meta.url));
const storageSrc = fileURLToPath(new URL('./packages/storage/src/index.ts', import.meta.url));
const storageRoot = fileURLToPath(new URL('./packages/storage/src', import.meta.url));
const llmSrc = fileURLToPath(new URL('./packages/llm/src/index.ts', import.meta.url));
const llmRoot = fileURLToPath(new URL('./packages/llm/src', import.meta.url));
const serverSrc = fileURLToPath(new URL('./apps/server/src/index.ts', import.meta.url));
const serverRoot = fileURLToPath(new URL('./apps/server/src', import.meta.url));

// 不使用 vitest.workspace.ts（已废弃），S0/S1 使用单根 Node 环境。
export default defineConfig({
  resolve: {
    alias: [
      { find: /^@lintwiki\/core$/, replacement: coreSrc },
      { find: /^@lintwiki\/core\/(.*)$/, replacement: `${coreRoot}/$1` },
      { find: /^@lintwiki\/storage$/, replacement: storageSrc },
      { find: /^@lintwiki\/storage\/(.*)$/, replacement: `${storageRoot}/$1` },
      { find: /^@lintwiki\/llm$/, replacement: llmSrc },
      { find: /^@lintwiki\/llm\/(.*)$/, replacement: `${llmRoot}/$1` },
      { find: /^@lintwiki\/server$/, replacement: serverSrc },
      { find: /^@lintwiki\/server\/(.*)$/, replacement: `${serverRoot}/$1` },
    ],
  },
  test: {
    environment: 'node',
    include: ['packages/*/tests/**/*.test.ts', 'apps/*/tests/**/*.test.ts', 'apps/*/tests/**/*.test.tsx'],
    reporters: ['default'],
    passWithNoTests: false,
    // JSONL 写入锁自身的超时预算是 10s，子进程冷启动测试也要真实拉起 CLI。
    // Vitest 默认 5s 会在 Windows 全量并发高负载（杀毒扫描/本地模型占 CPU）时提前截断，
    // 造成一批正确用例同时假超时；放宽到 20s，不影响 run-vitest 对任何非零退出的严格判失败。
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
