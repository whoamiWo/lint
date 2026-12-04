import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseFrontmatter, resolvePageKey, sha256, isRealPathWithin, type LintWikiConfig } from '@lintwiki/core';
import { detectConflicts } from '@lintwiki/core/claims/conflict';
import { normalizeClaims } from '@lintwiki/core/claims/normalize';
import { createExtractor, InMemoryExtractionCache, withCache, withFallback, LocalDeterministicExtractor, ProviderHttpError } from '@lintwiki/llm';
import { SqliteStore } from '@lintwiki/storage';
import { persistNormalizedClaims } from '@lintwiki/core/claims/persist';
import { loadConfigFromWorkspace } from './preview.js';

export interface ExtractCommandOptions {
  cwd: string;
  source?: string;
  json?: boolean;
  /** 显式授权远端模型；未授权时远端 provider 不会发起任何请求。 */
  allowRemote?: boolean;
  /** 持久化合法 Claim/Provenance 到 SQLite，不写 Markdown。 */
  persist?: boolean;
  loadConfig?: (cwd: string) => Promise<LintWikiConfig>;
  out: (text: string) => void;
  err: (text: string) => void;
}

const PROMPT_VERSION = 'claims-v1';

/**
 * 密钥只从环境变量读，不进 config.json，也不出现在任何输出里。
 * Ollama 是本地服务，不需要密钥。
 */
export function apiKeyFromEnv(provider: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (provider === 'openai') return env.OPENAI_API_KEY || undefined;
  if (provider === 'anthropic') return env.ANTHROPIC_API_KEY || undefined;
  return undefined;
}

/**
 * 只读命令：对单个来源运行候选抽取，展示证据、被丢弃的候选与冲突。
 * 不写 Wiki、不写索引，也不需要 API key（默认本地确定性抽取）。
 */
export async function runExtractCommand(options: ExtractCommandOptions): Promise<number> {
  const loadConfig = options.loadConfig ?? loadConfigFromWorkspace;
  const config = await loadConfig(options.cwd);
  if (!options.source) {
    options.err('请用 --source 指定一个来源文件的相对路径。\n');
    return 2;
  }

  const sourcesDir = resolve(options.cwd, config.sources);
  const sourcePath = resolve(sourcesDir, options.source);
  if (!isRealPathWithin(sourcesDir, sourcePath) || sourcePath === sourcesDir) {
    options.err('来源路径必须是来源目录内的文件，不能使用绝对路径、.. 或指向目录外的链接。\n');
    return 2;
  }

  let content: string;
  try {
    content = await readFile(sourcePath, 'utf8');
  } catch {
    options.err(`找不到来源文件：${options.source}\n`);
    return 2;
  }

  const providerConfig = {
    provider: config.providers.default,
    ...(config.providers.model ? { model: config.providers.model } : {}),
    ...(config.providers.baseUrl ? { baseUrl: config.providers.baseUrl } : {}),
    ...(() => {
      const apiKey = apiKeyFromEnv(config.providers.default);
      return apiKey ? { apiKey } : {};
    })(),
    promptVersion: PROMPT_VERSION,
  };

  // 远端 provider 默认拒绝：先展示将要发送的范围与模型，由用户显式授权。
  if (config.providers.default !== 'local-deterministic' && options.allowRemote !== true) {
    const estimatedTokens = Math.ceil(content.length / 2);
    options.err(
      `当前配置使用远端模型 ${config.providers.default}` +
        (config.providers.model ? `（${config.providers.model}）` : '') +
        `，默认不会发送内容。\n`,
    );
    options.err(`将要发送：1 个文件（${options.source}），约 ${estimatedTokens} tokens。\n`);
    if (config.providers.default !== 'ollama' && !apiKeyFromEnv(config.providers.default)) {
      const name = config.providers.default === 'openai' ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY';
      options.err(`未检测到 ${name}，授权后请求会因为缺少密钥而失败。\n`);
    }
    options.err('确认授权后重新运行并加上 --allow-remote。\n');
    options.err('如果想完全离线，请把 providers.default 改为 local-deterministic。\n');
    return 2;
  }

  const primary = createExtractor(providerConfig);
  const guarded =
    config.providers.default === 'local-deterministic'
      ? primary
      : withCache(withFallback(primary, new LocalDeterministicExtractor()), new InMemoryExtractionCache(), config.providers.model);

  let extraction: Awaited<ReturnType<typeof guarded.extract>>;
  try {
    extraction = await guarded.extract({
      sourcePath: options.source,
      content,
      contentHash: sha256(content),
      promptVersion: PROMPT_VERSION,
      ...(config.providers.model ? { model: config.providers.model } : {}),
    });
  } catch (error) {
    // 授权/配置类错误（4xx）不会回退本地：提示用户修配置，而不是让本地结果顶上。
    const message = error instanceof Error ? error.message : String(error);
    options.err(`抽取失败：${message}` + (error instanceof ProviderHttpError && error.status >= 400 && error.status < 500 ? '（请检查密钥、模型名与服务配置；此类错误不会自动回退本地。）' : '') + '\n');
    return 2;
  }

  const normalized = normalizeClaims({
    claims: extraction.claims,
    sourcePath: options.source,
    sourceContent: content,
    provenance: extraction.provenance,
  });
  // 候选要挂在实际页面 key 上，而不是源文件路径：
  // frontmatter / explicit 策略下两者不同，挂错会让页面详情与冲突检测看不到候选。
  const mapping = resolvePageKey({
    relativePath: options.source,
    frontmatter: parseFrontmatter(content).data,
    config,
  });
  const pageKey = 'pageKey' in mapping ? mapping.pageKey : options.source.replace(/\.md$/i, '');
  // conflictKey 与 Web/落库侧用同一套算法（含 pageKey），否则输出的 key 交给 resolve 会「找不到」。
  const conflicts = detectConflicts(normalized.claims, { pageKey });
  let persisted: { claims: number; provenance: unknown } | undefined;
  if (options.persist) {
    const store = new SqliteStore({ filename: join(options.cwd, '.lintwiki', 'index.sqlite') });
    try {
      persisted = await persistNormalizedClaims({
        store,
        pageKey,
        sourcePath: options.source,
        sourceContent: content,
        claims: normalized,
        provenance: extraction.provenance,
        usage: extraction.usage,
      });
    } finally {
      await store.close();
    }
  }

  if (options.json) {
    options.out(`${JSON.stringify({
      source: options.source,
      provider: extraction.provenance.provider,
      model: extraction.provenance.model,
      fallbackFrom: extraction.provenance.fallbackFrom ?? null,
      claims: normalized.claims,
      dropped: normalized.dropped,
      conflicts,
      usage: extraction.usage,
      persisted: persisted ? { claims: persisted.claims } : null,
    }, null, 2)}\n`);
    return 0;
  }

  options.out(`来源：${options.source}\n`);
  options.out(
    `生成方式：${extraction.provenance.provider}` +
      (extraction.provenance.model ? `（${extraction.provenance.model}）` : '') +
      (extraction.provenance.fallbackFrom ? `，已从 ${extraction.provenance.fallbackFrom} 回退` : '') +
      '\n',
  );
  options.out(`候选结论 ${normalized.claims.length} 条，证据不足被丢弃 ${normalized.dropped.length} 条。\n`);
  if (extraction.provenance.provider !== 'local-deterministic') {
    options.out(
      `用量：${extraction.usage.inputTokens} 输入 / ${extraction.usage.outputTokens} 输出 tokens，估算成本 $${extraction.usage.estimatedCostUsd.toFixed(6)}\n`,
    );
  }

  for (const claim of normalized.claims) {
    const evidence = claim.evidence[0];
    options.out(`- ${claim.text}（来源：${evidence?.sourcePath}:${evidence?.startLine}）\n`);
  }
  if (conflicts.length > 0) {
    options.out(`\n发现 ${conflicts.length} 组互相矛盾的结论（仅作为候选，不会自动裁决）：\n`);
    for (const conflict of conflicts) {
      options.out(`- ${conflict.subject} · ${conflict.predicate}：${conflict.claims.map((claim) => claim.object).join(' / ')}\n`);
    }
  } else {
    options.out('\n未发现互相矛盾的结论。\n');
  }
  options.out(options.persist
    ? `\n已持久化 ${persisted?.claims ?? 0} 条候选 Claim（未写入任何 Wiki 页面）。\n`
    : '\n本次为只读预览，未写入任何 Wiki 页面。\n');
  return 0;
}
