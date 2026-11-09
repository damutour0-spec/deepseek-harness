# EAAGP-004 Human 决策卡

| ID | 主题 | 选项 | 推荐 | 安全默认 | 决策人 | 签批 |
|---|---|---|---|---|---|---|
| H-MKT-01 | 首期上架对象 | A RoleDefinition / B RolePackage / C 受控投影 | C | 不开放 | Human | __ |
| H-MKT-02 | 获取/订阅/安装/升级术语 | A 统一 AcquisitionRequest / B 多对象 | A | 默认拒绝 | Human | __ |
| H-MKT-03 | 上架审核与 PackageRelease 审批 | A 分离 / B 复用同一审批流 | A | 禁止自审 | Human | __ |
| H-MKT-04 | 可见范围/跨租户/外部来源 | A 精确 ShareGrant / B 不开放 | A | 跨租户拒绝 | Human | __ |
| H-MKT-05 | 升级授权/撤权/下架政策 | 引用 H-SEC-02 四项空白参数 | 待 Human 填参 | 已部署按政策 | Human | __ |
| H-MKT-06 | 评价/外部来源/公开市场/计费 | 继续排除或另立需求 | 继续排除 | 不开放 | Human | __ |

H-SEC-02 四项参数 (Action/资源范围、最长期限、敏感原文、已部署实例撤权) 仍空白，不得冒充已批准。
