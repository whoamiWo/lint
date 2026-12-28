import { z } from 'zod';
import { LintWikiError } from '../errors/codes.js';

const pathField = z
  .string()
  .min(1, '路径不能为空')
  .refine((value) => value.trim().length > 0, '路径不能只有空白');

/** 区块 key 会成为标记的一部分，限制为小写 slug 以免解析歧义。 */
const blockKeySchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/, '区块 key 只能使用小写字母、数字和连字符，且不能以连字符开头');

/** 页面相对路径：禁止绝对路径与目录逃逸。 */
const relativePagePath = z
  .string()
  .min(1)
  .refine((value) => !value.startsWith('/') && !value.startsWith('\\'), '页面路径必须是相对路径')
  .refine((value) => !/^[a-zA-Z]:/.test(value), '页面路径不能包含盘符')
  .refine((value) => !value.split(/[\\/]/).includes('..'), '页面路径不能跳出 Wiki 目录');

const providerSchema = z.enum(['local-deterministic', 'openai', 'anthropic', 'ollama']);

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return normalized === 'localhost' || normalized.endsWith('.localhost')
    || normalized === '::1' || normalized === '0:0:0:0:0:0:0:1'
    || /^127(?:\.\d{1,3}){3}$/.test(normalized);
}

/** 携带密钥的 provider 只允许 HTTPS 或本机回环地址上的 HTTP。 */
function isInsecureRemoteBaseUrl(value: string): boolean {
  const url = new URL(value);
  return url.protocol === 'http:' && !isLoopbackHostname(url.hostname);
}

export const pageMappingSchema = z
  .object({
    strategy: z.enum(['frontmatter', 'directory', 'explicit']).default('frontmatter'),
    frontmatterKey: z.string().min(1).default('wiki_page'),
    explicit: z.record(z.string(), relativePagePath).default({}),
  })
  .strict()
  .default({ strategy: 'frontmatter', frontmatterKey: 'wiki_page', explicit: {} });

export const providersSchema = z
  .object({
    default: providerSchema.default('local-deterministic'),
    model: z.string().min(1).optional(),
    baseUrl: z.string().url().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if ((value.default === 'openai' || value.default === 'anthropic') && value.baseUrl && isInsecureRemoteBaseUrl(value.baseUrl)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['baseUrl'],
        message: 'OpenAI/Anthropic 的 HTTP baseUrl 只能使用 loopback 地址，其他地址必须使用 HTTPS',
      });
    }
    const needsModel = value.default !== 'local-deterministic';
    if (needsModel && !value.model) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['model'],
        message: `使用 ${value.default} 时必须指定 model，避免运行到一半才失败`,
      });
    }
  });

export const configSchema = z
  .object({
    version: z.literal(1).default(1),
    sources: pathField,
    wiki: pathField,
    ignore: z.array(z.string().min(1)).default([]),
    blockKeys: z
      .array(blockKeySchema)
      .min(1)
      .default(['summary', 'entries'])
      .refine((keys) => new Set(keys).size === keys.length, '区块 key 不能重复'),
    pageMapping: pageMappingSchema,
    providers: providersSchema.default({ default: 'local-deterministic' }),
    batch: z
      .object({
        /**
         * 单次预览最多处理多少个页面。
         * 首次导入时用分批避开一次性长任务（远端 provider）；默认值足够大，
         * 普通导入（数百页）不会被无故打断。
         */
        maxPagesPerBatch: z.number().int().min(1).max(2000).default(200),
        /** 超过该估算成本必须先获得用户确认。 */
        confirmAboveTokens: z.number().int().min(0).default(50_000),
      })
      .strict()
      .default({ maxPagesPerBatch: 200, confirmAboveTokens: 50_000 }),
    extraction: z
      .object({
        /** 单个来源最多导入多少条条目；超出会被截断并在预览里提醒。 */
        maxEntriesPerSource: z.number().int().min(1).max(5000).default(50),
        /** 单条条目的最大字符数，过长的是目录/段落而非要点。 */
        maxEntryLength: z.number().int().min(1).max(10_000).default(400),
      })
      .strict()
      .default({ maxEntriesPerSource: 50, maxEntryLength: 400 }),
    // 可选外部 PDF 转换器（MinerU CLI 路径或命令名）。不配置则只用内置文本层解析。
    pdfParser: z
      .object({
        mineruCommand: z.string().min(1).max(260).refine((value) => !/[\r\n\0]/.test(value), '命令名不能包含换行或空字符').default('mineru'),
      })
      .strict()
      .optional(),
  })
  .strict();

export type LintWikiConfig = z.infer<typeof configSchema>;
export type ProviderName = z.infer<typeof providerSchema>;

/**
 * 默认配置不包含任何密钥，也不要求网络。
 * 纲领 B3：无模型 key 时也必须能产出可读 Wiki。
 */
export const DEFAULT_CONFIG: LintWikiConfig = configSchema.parse({
  sources: 'sources',
  wiki: 'wiki',
});

export function parseConfig(input: unknown): LintWikiConfig {
  const result = configSchema.safeParse(input);
  if (!result.success) {
    const first = result.error.issues[0];
    throw new LintWikiError('CONFIG_INVALID', {
      details: {
        path: first?.path.join('.') ?? '',
        reason: first?.message ?? '未知问题',
        issueCount: result.error.issues.length,
      },
    });
  }
  return result.data;
}
