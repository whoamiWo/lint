/**
 * 必须在**任何** @lintwiki/storage import 之前加载。
 *
 * node:sqlite 的 ExperimentalWarning 在模块求值阶段就触发，
 * 在入口函数体里再调用 silenceKnownWarnings 已经太晚——
 * 那条警告已经按默认处理器打印到 stderr，每次 CLI 调用（含 --help）都会污染管道。
 * 所以这个模块只做一件事：注册过滤，并且被入口的第一个 import 引入。
 */
import { silenceKnownWarnings } from './warnings.js';

silenceKnownWarnings();
