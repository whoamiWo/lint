/**
 * 极简参数解析：只支持 `--flag <值>`、`--flag=<值>` 与布尔 `--flag`。
 *
 * 两条硬约束（各有一条血案）：
 * 1) 两种形式必须都认识。`--plan=<id>` 被静默忽略时，apply 会回退到「最近一次预览」，
 *    用户以为应用了指定计划，实际写了另一份内容。
 * 2) 不认识的标志必须报错。`apply --dry-run` 被静默吞掉时，dry-run 不是 dry-run，
 *    Wiki 被真实改写。
 */

export interface CommandSpec {
  /** 需要取值的标志，如 ['--root', '--plan']。 */
  readonly valued: readonly string[];
  /** 布尔标志，如 ['--json']。 */
  readonly boolean: readonly string[];
}

export interface ParsedArgs {
  /** 非 `--` 开头的位置参数，按原顺序。 */
  readonly positionals: string[];
  /** valued 标志 → 取值；出现多次时取最后一次（与多数 CLI 一致）。 */
  readonly values: Map<string, string>;
  /** 布尔标志集合。 */
  readonly booleans: Set<string>;
}

export type ParseResult = { ok: true; args: ParsedArgs } | { ok: false; message: string };

/** 各命令允许的标志集合：解析器凭它拒绝拼错或陈旧的标志。 */
export const COMMAND_SPECS: Record<string, CommandSpec> = {
  scan: { valued: ['--root'], boolean: [] },
  preview: { valued: ['--root'], boolean: ['--json'] },
  apply: { valued: ['--root', '--plan'], boolean: ['--json'] },
  issues: { valued: ['--root'], boolean: ['--json'] },
  extract: { valued: ['--root', '--source'], boolean: ['--json', '--allow-remote', '--persist'] },
  serve: { valued: ['--root', '--port', '--web-root'], boolean: ['--no-open', '--self-check'] },
  doctor: { valued: ['--root', '--run'], boolean: ['--recover', '--mark-completed', '--json'] },
  claims: { valued: ['--root', '--key', '--note'], boolean: ['--json'] },
  conflicts: { valued: ['--root', '--conflict', '--winner', '--note'], boolean: ['--json'] },
  search: { valued: ['--root'], boolean: ['--json'] },
};

export function parseArgs(argv: readonly string[], spec: CommandSpec): ParseResult {
  const positionals: string[] = [];
  const values = new Map<string, string>();
  const booleans = new Set<string>();

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined || !arg.startsWith('--')) {
      if (arg !== undefined) positionals.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    const name = eq === -1 ? arg : arg.slice(0, eq);
    if (spec.boolean.includes(name)) {
      // 布尔标志带值（--json=true）多半是拼写错误，不猜语义。
      if (eq !== -1) return { ok: false, message: `${name} 不接受取值（去掉 = 后面的内容）。` };
      booleans.add(name);
      continue;
    }
    if (spec.valued.includes(name)) {
      const inlineValue = eq === -1 ? undefined : arg.slice(eq + 1);
      let value = inlineValue;
      if (value === undefined) {
        const next = argv[index + 1];
        // 下一个标志被误吞作取值是典型的缺值场景（--root --json）。
        if (next === undefined || next.startsWith('--')) {
          return { ok: false, message: `${name} 缺少取值。` };
        }
        value = next;
        index += 1;
      }
      // 缺值必须报错：「没给值」与「给默认值」完全是两回事，
      // 例如 `--root=`（环境变量为空）曾静默回退到当前目录并在那里写文件。
      if (value.length === 0) {
        return { ok: false, message: `${name} 缺少取值。` };
      }
      values.set(name, value);
      continue;
    }
    return { ok: false, message: `未知选项：${name}（请用 lintwiki --help 查看可用命令与选项）。` };
  }
  return { ok: true, args: { positionals, values, booleans } };
}
