# S7.159：无效抽取不得清空旧结论

## 问题

normalizeClaims 将伪造引用放入 dropped；persistNormalizedClaims 对空有效数组仍执行按来源替换，从而删除该来源所有既有有效 claims。事务只能保证删除完整，不能防止误删。

## 变更

- 已实现：本批有候选但全部无效时以 MODEL_UNAVAILABLE 拒绝持久化；真正零候选的合法空抽取仍允许收敛。
- 已补回归：QUOTE_NOT_FOUND 的伪造替换失败且旧 claims 完整保留。

## 验证

- 修复前：persist resolved { claims: 0 } 并删除旧记录。
- claims/extract 定向 14 tests；typecheck 通过。

## 不做项

- 部分无效、部分有效的批次仍按既有规则保存有效部分。
