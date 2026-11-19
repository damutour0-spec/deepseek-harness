# EAAGP-004 领域场景元数据 (DESIGN-E0)
# 场景实现在 run_validation.py 的 scenarios() 与 _sc2.._sc18 辅助函数。
SCENARIOS = [
 ("MKT-01","合格精确来源建草稿且来源/闭包/评估/digest 一致","REQ-MKT-001"),
 ("MKT-02","未冻结/闭包缺失/越权/不合格来源拒绝且无副作用","REQ-MKT-001"),
 ("MKT-03","必填元数据与截图附件敏感边界与职责分离","REQ-MKT-002"),
 ("MKT-04","非法状态流转拒绝; 已发布修改生成新 Revision","REQ-MKT-003"),
 ("MKT-05","目录授权过滤/分页/计数/错误不泄露隐藏条目","REQ-MKT-004"),
 ("MKT-06","stale/样本不足/依赖漂移/兼容 UNKNOWN 不显示安全结论","REQ-MKT-005"),
 ("MKT-07","canonical payloadHash 可重算; 同键同载荷返回首结果","REQ-MKT-007"),
 ("MKT-08","同键异载荷 409; IN_PROGRESS 无双申请/审批/安装","REQ-MKT-007"),
 ("MKT-09","版本/目标/范围/策略变化使旧审批失效需新 nonce","REQ-MKT-007"),
 ("MKT-10","获批安装只生成固定快照并调用 Release/Assignment","REQ-MKT-008"),
 ("MKT-11","无 Release/兼容实例/越权时失败关闭","REQ-MKT-008"),
 ("MKT-12","受理/审批/Execution/Desired/Observed/ready 不混态","REQ-MKT-008"),
 ("MKT-13","新版本不静默替换; 升级需新评估审批授权决策","REQ-MKT-006"),
 ("MKT-14","可见/raw/申请/安装/执行权限独立","REQ-MKT-009"),
 ("MKT-15","撤权使后续动作经实际 PEP 拒绝","REQ-MKT-009"),
 ("MKT-16","下架限制新发现获取但保留历史安装运行审计","REQ-MKT-003"),
 ("MKT-17","审计 hash 一致; raw/export 再授权; 拒绝留审计","REQ-MKT-010"),
 ("MKT-18","并发申请/审批/升级/部分失败与恢复保持唯一副作用","REQ-MKT-008"),
]
