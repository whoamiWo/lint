/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'core-no-apps',
      comment: 'core 是领域层，不得依赖表现层（apps）。',
      severity: 'error',
      from: { path: '^packages/core/' },
      to: { path: '^apps/' },
    },
    {
      name: 'core-no-storage',
      comment: 'core/src 只依赖抽象 StorePort；真实 storage 实现仅允许出现在集成测试中。',
      severity: 'error',
      from: { path: '^packages/core/src/' },
      to: { path: '^packages/storage/' },
    },
    {
      name: 'core-no-react',
      comment: '领域层与 UI 技术栈解耦。',
      severity: 'error',
      from: { path: '^packages/core/' },
      to: { path: 'node_modules/(react|react-dom|vite)' },
    },
    {
      name: 'storage-no-core-rules',
      comment: '仓储层只认端口，不依赖领域业务实现。',
      severity: 'error',
      from: { path: '^packages/storage/' },
      to: { path: '^packages/core/src/(plan|apply|lint|synth)/' },
    },
    {
      name: 'llm-only-imports-contracts',
      comment:
        '适配层可依赖 core 的 ports、claims、synth、errors（纯类型、纯函数与错误契约），但不得依赖编排模块（plan/apply/lint/slice）。',
      severity: 'error',
      from: { path: '^packages/llm/' },
      to: {
        path: '^packages/core/',
        pathNot: '^packages/core/src/(ports|claims|synth|errors)/',
      },
    },
    {
      name: 'llm-no-storage',
      comment: '适配层不直接访问索引。',
      severity: 'error',
      from: { path: '^packages/llm/' },
      to: { path: '^packages/storage/' },
    },
    {
      name: 'read-routes-no-llm',
      comment: '纲领 A1：读路径禁止合成，读路由不得依赖 LLM 适配层。',
      severity: 'error',
      from: { path: '^apps/server/src/routes/read' },
      to: { path: '^packages/llm/' },
    },
    {
      name: 'web-no-app-imports',
      comment: '浏览器端不得依赖 Node 应用代码（自身内部模块除外）。',
      severity: 'error',
      from: { path: '^apps/web/' },
      to: { path: '^apps/', pathNot: '^apps/web/' },
    },
    {
      name: 'cli-only-depends-server',
      comment: 'CLI 作为装配根只能依赖 server，不能横向依赖其他 apps。',
      severity: 'error',
      from: { path: '^apps/cli/' },
      to: { path: '^apps/', pathNot: '^apps/(cli|server)/' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)node_modules/|dist/|coverage/' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.typecheck.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json'],
    },
    reporterOptions: {
      text: { highlightFocused: true },
    },
  },
};
