#!/usr/bin/env node
// 容器入口：先按清单补齐迁移，再启动治理面 API。迁移失败则不启动服务。

import { runMigrations } from './migrate-up.mjs';

await runMigrations();
await import('../dist/index.js');
