# Skill Registry Bundle（M1-5）

DSH Host 插件：通过 `ctx.skills.registerProvider` 注册一个**远程 SkillProvider**，从中心技能库（治理面 `/skills`）拉取 skill，实现「一次注册、多实例复用」。

## 结构

- `index.js` — 插件入口，`apply(ctx, config)` 注册 SkillProvider
- `cordis.patch.yml` — Loader 补丁，`config.registryUrl` 指向中心技能库
- `package.json` — `dsh.bundle.patch` 声明

## 安装

```bash
# 通过 DSH 插件管理器安装本 bundle（install_bundle）
# registryUrl 默认 http://localhost:3000/skills，可改 config 覆盖
```

## 数据契约（与治理面 /skills 对齐）

- `GET /skills` → `{ skills: [{ name, description, whenToUse, invocation }] }`
- `GET /skills/:name` → `{ name, description, whenToUse, content }`
