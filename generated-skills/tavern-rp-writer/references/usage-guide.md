# 使用与平台说明（tavern-rp-writer）

## 上传方式说明（Gemini Desktop / Web）

- Gemini Desktop 的 **Upload skill** 窗口接收**文件夹（含根目录 `SKILL.md` 与纯 `.md` 参考文件）**或**单个 `SKILL.md` 文件**，不直接接收 `.zip` 压缩包。
- **推荐上传方式 1（文件夹）**：直接拖入导出的 `tavern-rp-writer/` 文件夹（本包采用扁平一级 `references/*.md` 结构，无多余嵌套子目录）。
- **推荐上传方式 2（单文件兜底）**：如拖拽文件夹遇到校验波动，直接上传 `tavern-rp-writer-single/SKILL.md` 即可包含全部已选写作预设与输出契约。
- **`.zip` 文件**：仅用于本地备份或传输存档，上传前请解压后拖入文件夹。

## 平台能力对比

| 平台 | 是否支持 `SKILL.md` | 是否支持 `Connected folders` 本地目录挂载 | 推荐运行模式 |
| --- | --- | --- | --- |
| **Gemini Web 浏览器版** | 支持 | **不支持** | 纯聊天 Mode C（零挂载） |
| **Gemini Desktop App（Windows / macOS）** | 支持 | **支持（仅桌面端 `Task` → `Connected folders`）** | 纯聊天 Mode C 或可选目录投影模式 |

## 当前包配置

- **技能包标识**：`tavern-rp-writer`
- **内容哈希（前 16 位）**：`515c1a2612f8e276`
- **桌面端可选目录协议**：已启用（仅桌面端 `Task` → `Connected folders` 时生效）

## 更新与重新上传提示

- 每当你修改写作预设勾选、角色卡摘要、自定义补充说明或切换目录协议开关时，技能包的内容哈希会随之变化。
- Companion 侧边栏会提示哈希不一致；此时重新导出文件夹或单文件 `SKILL.md` 并上传覆盖即可。
- 涉及 `{{getvar}}`、`<% ... %>` EJS 或 `@D0` 等每轮动态计算的逻辑，仍由本地 Companion 端编译进当轮提示词，无需重复上传 Skill。
