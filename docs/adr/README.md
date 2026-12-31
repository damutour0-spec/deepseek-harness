# ADR（架构决策记录）

本目录记录不可逆或难以回退的架构决策，与代码同仓、随 PR 评审。

## 约定

- 文件名：`NNNN-小写短横线标题.md`，四位数自增。
- 状态：`proposed | accepted | superseded | deprecated`。
- 变更决策先写 ADR 再改代码（根 README 铁律 2）。

## 模板

```markdown
# NNNN. 标题

- 状态：accepted
- 日期：YYYY-MM-DD
- 决策者：

## 背景
## 决策
## 备选方案
## 后果（正面/负面）
```

## 记录

| 编号 | 标题 | 状态 |
|---|---|---|
| 0001 | 工具边界采用 MCP、数据访问走数仓 ADS/DWS | accepted |
| 0002 | 工具命名空间 | accepted |
| 0003 | 五层资产模型 | accepted |
| 0004 | 详细设计路线图 | accepted |
| 0005 | Assignment 权威 | accepted |
| 0006 | Session/Event 双模式与 UsageGrant/AutomationSubscription（平台 ADR-8） | accepted |
| 0007 | 自动化与调度板块（平台 ADR-9） | accepted |
| 0008 | DSH 资源注册与 attestation 门禁（平台 ADR-10） | accepted |
| 0009 | 会话资源交付（平台 ADR-11） | accepted |
| 0010 | Tool Gateway / ToolGrant / 本地执行（平台 ADR-12） | accepted |
| 0011 | market-install 退役与历史迁移（平台 ADR-13） | accepted |
| 0012 | 立即终止安全点与离线 fail-closed（平台 ADR-14） | accepted |
| 0013 | [Orca 作为研发执行的受监督编排层](./0013-orca-supervised-engineering-orchestration.md) | proposed（待 Human 批准） |
| 0020 | [BuildArtifact contentDigest 绑定 knowledge 依赖（v2 口径）](./0020-buildartifact-content-digest-knowledge.md) | accepted |
| 0021 | [端点受众注册表（G1-B：路由专用受众门）](./0021-endpoint-audience-registry.md) | accepted（实现完成；生产未部署） |
| 0022 | [租户级配置覆盖（tenant_config：租户 > 全局 > 内置默认）](./0022-tenant-config-override.md) | accepted（实现/迁移/测试完成；生产未应用、未开启门） |
| 0023 | [冻结基线的资产清单改为生产六类，Connector 保留为交付通道](./0023-baseline-six-asset-classes.md) | accepted（2026-12-12，Owner / Human；接受后另开 docs-only PR 更新冻结正文） |
| 0024 | [BuildArtifact contentDigest 绑定 Ontology 依赖（v3 口径）](./0024-artifact-content-digest-ontology.md) | proposed（安全边界 L2；合并需 Owner 批准） |
| 0025 | [Manifest v2 签名绑定 signedAt](./0025-manifest-signedat-binding.md) | Accepted / Frozen（2026-12-31，Owner 15:29 CST 批复 `msg_2b947d239388`；绑定 `docs/contracts/manifest-field-list-v2.md`；不单独声称 M4 通过） |
