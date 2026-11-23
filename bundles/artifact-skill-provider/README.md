# @mfg/artifact-skill-provider

EAAGP E3-7 的 **ARTIFACT → DSH SkillProvider 桥接**（task-8）。

## 为什么需要

E3-7 按 ADR（`docs/adr/E3-7-artifact-single-source.md`）只允许一个技能来源：治理面下发的
`delivery: ARTIFACT` 条目。node-agent 会把验签通过的 skill 字节落盘到：

```
<sessionsRoot>/<sessionId>/artifacts/SKILL.<entryRef>@<version>
```

但 DSH 侧原本没有任何 provider 读取这些文件（`bundles/skill-registry` 走的是远程 `/skills`，
已在 E3-7 preset 中移除）。于是出现「字节已交付、Agent 却看不到技能」的断点。

本插件只做一件事：**读取这些已验签落盘文件并注册为 DSH SkillProvider**。

## 明确不做

- 不回退远程 `/skills` 或旧缓存（单一来源原则）
- 不重新计算/放宽 digest（校验在 node-agent 装载阶段完成）
- 任何异常都不冒泡到宿主：`list()` 失败返回 `{ candidates: [], complete: false }`，`get()` 失败返回 `undefined`

## 配置

| 键 | 说明 |
|---|---|
| `sessionsRoot` | 节点会话产物根目录；缺省读环境变量 `MFG_ARTIFACT_SKILLS_DIR` |
| `providerName` | 默认 `mfg-artifact-skills` |
| `maxSessions` | 扫描的会话目录上限，默认 200 |

## 名称规范化

DSH skill 名只允许 `^[a-z][a-z0-9-]*$`，而 entryRef 形如 `skill.e37.01`，
因此规范化为 `skill-e37-01`。原始 entryRef / version / sessionId 保留在 `metadata` 中以便追溯。

## 本地验证（CLI）

```bash
set MFG_ARTIFACT_SKILLS_DIR=C:\eaagp\node-agent\artifacts\dsh.win.1\sessions
dsh --profile sdk --patch <会话产物>/cordis.patch.yml
# skill 列表应出现 skill-e37-01，且可被调用
```
