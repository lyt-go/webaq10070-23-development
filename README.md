# 构建溯源审查台

登记构建产物溯源，核对编译版本中的依赖列表与签名摘要。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 许可复核（部署验证依据）

许可证审计模块只登记合规判定，依赖清单只展示各包声明的许可，二者本身都不能作为一次部署的验证依据。
「许可复核（部署依据）」补齐这条链路，入口在依赖清单每条依赖的操作区：

1. **从依赖条目发起**：只快照包名、版本与原许可登记复核批次（生产/测试用途分行），
   依赖清单上的真实条目与原许可全程不被改写，返回后可逐条核对。
2. **审计详情按需调取**：受理时不预取任何审计资源；进入复核步骤后，由浏览器显式调取
   `audit-resource` 详情（含审计条目与同许可依赖匹配），没有有效审计时该步直接失败。
3. **按实际适用许可与用途确认**：最终确认逐行判定，审计的「使用范围」必须覆盖申请用途、
   审计已确认且判定合规/已豁免，覆盖则「继续」并完结，否则「退回」并列出同许可其他有效依据。
4. **范围更正联动**：审计使用范围被更正（如生产环境→测试环境）后，同批及其他在途复核中
   仍在核对的申请立即重判，明确原复核能否继续、哪部分退回、是否已有其他有效依据；
   已完结的历史轮次保留留痕，不被改写。
5. **公开结果与部署核验**：复核页的公开结果区按「包 + 用途」展示最新轮次、结论、依据及
   依据当前是否仍有效，接收人可核实完结的是哪一轮生产范围；测试记录按其实际适用的测试范围办理。
   在部署验证页「确认部署」前必须通过许可核验（生产/预发映射生产范围，测试/开发映射测试范围），
   通过才执行确认并出具回执（LR-RCPT-XXXX），回执号与复核轮次写入部署记录备注。

复核数据独立持久化在 `localStorage` 键 `build-trace-desk:license-reviews`，与通用模块的
`build-trace-desk:entries` 互不污染；清空复核数据用复核列表页的「清空复核数据」按钮。
场景化验证脚本：`npm run test:review`（主流程三场景）与 `npm run test:review-edge`（边界场景）。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台（dep 页含复核入口，deploy 页含许可核验）
│   ├── src/views/LicenseReviewView.vue  许可复核列表/详情/公开结果/范围更正
│   ├── src/domain/           每个模块独立数据计算与状态逻辑（license-review.ts 为复核领域规则）
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/api/license-review-service.ts  复核生命周期：受理→调取资源→确认→更正重判→部署核验
│   ├── src/api/audit-resource.ts  审计详情资源（进入复核步骤才调取）
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   │                          （review-types.ts、review-store.ts 为复核专用类型与存储）
│   ├── scripts/              许可复核端到端场景脚本（esbuild 打包后 node 运行）
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 构建产物 | `artifact` | 构建产物 | 产物路径、编译版本、签名摘要 |
| 依赖清单 | `dep` | 依赖清单 | 包名、安装版本、许可类型 |
| 锁定文件 | `lock` | 锁定文件 | 文件路径、锁定算法、锁定版本 |
| 许可证审计 | `license` | 许可证审计 | 许可名称、使用范围、合规判定 |
| 漏洞记录 | `vuln` | 漏洞记录 | 漏洞编号、受影响包、严重等级 |
| 补丁管理 | `patch` | 补丁管理 | 补丁编号、目标版本、应用时刻 |
| 构建配置 | `config` | 构建配置 | 配置键、配置值、生效环境 |
| 流水线记录 | `pipeline` | 流水线记录 | 运行编号、触发人、执行时长 |
| 签名验证 | `sign` | 签名验证 | 签名对象、签名算法、验证结果 |
| 环境变量 | `env_var` | 环境变量 | 变量键、脱敏值、注入方式 |
| 镜像层 | `docker` | 镜像层 | 层摘要、创建指令、层体积 |
| 构建缓存 | `cache2` | 构建缓存 | 缓存键、命中次数、失效规则 |
| 回滚记录 | `rollback` | 回滚记录 | 回滚版本、原版本号、回滚原因 |
| 构建标签 | `tag` | 构建标签 | 标签名称、绑定提交、创建时刻 |
| 构建监控 | `monitor` | 构建监控 | 监控项、阈值、当前值 |
| 审计日志 | `audit` | 审计日志 | 操作人、操作名称、操作时刻 |
| 密钥扫描 | `secrets` | 密钥扫描 | 扫描对象、命中规则、处理方式 |
| 部署验证 | `deploy` | 部署验证 | 部署环境、验证脚本、通过标记 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `build-trace-desk:entries` 这一项，或调用 `resetModule(模块)`。
