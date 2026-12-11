# EAAGP-004 验证指南

**阅读顺序**: current-state-matrix -> reuse-and-gap-analysis -> architecture-design-package -> cross-domain-contract-map -> marketplace-state-machines -> permission-matrix -> action-contract-proposals -> adr-contract-drafts -> sequence-diagrams -> data-structures -> data-contracts.schema -> data-examples -> ui-preview -> implementation-slices -> acceptance-plan。

**脚本命令**:

python .tasks/review/EAAGP-004/validation/run_validation.py
python .tasks/review/check-design-document-links.py
git diff --check -- .tasks/review/EAAGP-004

**通过条件**: 脚本退出码 0; 链接 broken=0; git diff --check 无输出。

**失败复现**: 改 data-examples.json 任意 digest 或删除必填字段再跑 run_validation.py，应非零退出。

**证据上限**: 全部为 DESIGN-E0 参考模型，不连接生产/浏览器/节点。
