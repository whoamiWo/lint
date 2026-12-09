# S7.167：部分无效抽取不覆盖旧结论

## 问题

全批无效保护只检查有效数为零；混入一条无效证据时仍以来源级 replace 删除未出现在剩余有效子集中的旧结论。

## 变更

- 已实现：任何 dropped 均拒绝本批替换，保留旧结论与旧 provenance。
- 已补回归：第一次两条有效，第二次一有效一伪造，拒绝后两条旧结论仍在。

## 验证

- 修复前红测：promise resolved "{ claims: 1, provenance: { …(12) } }" instead of rejecting。
- persist 7 tests 通过。

## 不做项

- 不把缺证据的候选静默当完整抽取，不放宽 quote 校验。
