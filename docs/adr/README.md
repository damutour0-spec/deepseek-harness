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
