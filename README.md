<div align="center">

<img src="./assets/nekopaper-icon.jpg" alt="NekoPaper Logo" width="96" height="96" />

# NekoPaper

**为 Gemini Desktop App（Task 模式 + Skills）打造的独立 MUJI 暖米白纸感互动小说伴侣**

<p>
  <a href="https://nodejs.org/"><img src="./assets/badges/nodejs.svg" alt="Node.js 20+" /></a>
  <a href="#-快速开始"><img src="./assets/badges/platform.svg" alt="Windows 11 24H2+" /></a>
  <a href="#-工作原理与通信链路"><img src="./assets/badges/gemini.svg" alt="Gemini Desktop Task + Skills" /></a>
  <a href="#-缘起与设计思考"><img src="./assets/badges/relay.svg" alt="Local Folder Zero Proxy" /></a>
  <a href="#-4-局域网手机伴侣-pwa"><img src="./assets/badges/mobile.svg" alt="LAN PWA E2EE" /></a>
</p>

[缘起与设计思考](#-缘起与设计思考) · [工作原理](#-工作原理与通信链路) · [核心特性](#-核心特性一览) · [快速开始](#-快速开始) · [目录结构](#-项目目录结构) · [致谢](#-致谢与生态参考)

</div>

---

**NekoPaper** 是一款独立运行的 Windows 桌面端互动小说阅读器与创作伴侣，专为 **Gemini Desktop App（`Task` 模式 + `Connected folders` + `Skills`）** 量身设计。它完整兼容社区主流 SillyTavern 角色卡（V2/V3）、多段式预设、外部与内嵌世界书、三层正则、QuickJS WASM EJS 模板、MVU 状态变量与前端美化脚本，通过**本地文件单向交换 + Skills 常驻注入 + 原生窗口自动磁吸**，让你以近乎零延迟的沉浸纸感体验直连原生 Gemini 模型进行长篇角色扮演。

---

## 💡 缘起与设计思考

这个项目的灵感直接源于 [**FACK-ANTHROPEEC/Tavern-In-AGY**](https://github.com/FACK-ANTHROPEEC/Tavern-In-AGY) —— 它令人惊艳地把完整的 SillyTavern 角色卡生态（MVU 变量、QuickJS WASM 沙箱版 EJS 世界书与暖墨书卷风楼层阅读器）带进了 Antigravity 侧边栏。

2026 年 12 月，**Gemini Desktop 桌面端的 `Task` 模式**正式具备了类似 Agent 的能力——支持挂载本地文件夹并直接读取、修改其中的文件（`Connected folders`）。看到这一特性后，我开始思考：**能否把这套完整的酒馆沉浸式体验，用最原生、最轻量的方式移植到 Gemini 桌面端？**

沿着这个想法实践下来，逐步形成了 NekoPaper 的四个核心设计选择：

### 1. 为什么用 `Skills` 注入常驻提示词？（Gems 暂停后的更优解）
由于 Google 官方暂停了 Gems 功能，**Skills** 成为了 Gemini 桌面端最自然、最稳定的特殊提示词注入载体。  
在架构分工上，NekoPaper 将提示词清晰地切分为**静 / 动两层**：
- **静态底盘进 Skill**：核心写作守则、输出结构契约（正文 / 选项 / 记忆摘要 / MVU 更新）以及挂载目录读写协议，只需上传一次 `generated-skills/tavern-rp-writer/` 即可稳定常驻；
- **动态上下文走 `turn_bundle.md`**：每轮都会调整开关的角色卡设定、超大风格预设、实时触发的世界书词条与近期对话窗口，由本地守护进程按需编译写入，**不塞进 Skill 重复吃 Token，也不用每次改预设就重传 Skill**。

### 2. 为什么走本地文件读写，而不是传统的 PG 反代？
相比搭建或接入各种正统 PG 反代方案，通过 `Connected folders` 在本机完成 `to_gemini/turn_bundle.md` → `from_gemini/out_<nonce>.md` 的文件读写协作，带来了三个肉眼可见的优势：
- **近乎零延迟的收发体验**：上下文打包与结果落盘全部发生在本地文件系统，彻底绕开了传统 PG 反代带来的额外网络跳转、中间层转换与转发排队延迟；
- **直连最原生、最根本的 Gemini 模型**：不经过第三方中转封装，原汁原味体验桌面端原生模型能力；
- **充分释放 Gemini 桌面端的使用额度**：无需额外维护反代通道或消耗外部高价 API，稳稳用上桌面端充沛的原生额度。

### 3. 意料之外的惊喜：`Task` 模式的多步调用与自动续读
实际使用中，我收获了一个非常惊喜的发现——**在 `Task` 模式下，哪怕单次读取 `turn_bundle.md` 遇到截断，`Task` 任务也能自主触发再次读取，把剩下的内容一路续读到文件末尾。**  
借助 `Task` 模式这种原生的多步工具调用能力，极大缓解了传统 PG 模式下“单次一次性输入/输出受限”所引发的反复截断与多次重发的问题。

### 4. 全栈自包含的轻量化独立架构
NekoPaper 采用单仓库自包含设计，内置独立 React 前端源码（`src/ui/`）、单文件构建流程（`npm run build:ui`）、核心运行时（`vendor/tavern-dist/`）以及 C# 编写的 Windows 原生窗口桥接器（`bin/gemini-win-bridge.exe`）。界面与管线均围绕 Gemini Desktop 桌面端协作场景精简设计，结构清晰，开箱即用且便于二次开发。

### 方案直观对比

| 对比维度 | 传统 PG 反代方案 | NekoPaper（Gemini Desktop `Task` + `Skills`） |
| :--- | :--- | :--- |
| **模型链路** | 需经过反代/网关转发，存在额外中转延迟 | **直连原生 Gemini 桌面端**，本地文件收发几乎零延迟 |
| **常驻提示词注入** | 依赖每次全量拼装或已暂停的 Gems | **Skills 一次上传稳定常驻** + 动态设定每轮按需编译 |
| **截断与重发** | 受单次一次性输入/输出受限影响，容易反复截断并多次重发 | **`Task` 模式多步调用支持自主续读**，大幅缓解反复截断与重发问题 |
| **额度与维护成本** | 易受反代稳定性、风控与额外额度限制 | **充分利用 Gemini 桌面端充沛原生额度**，零反代维护 |
| **本地隐私与资产管理** | 依赖外部代理服务或散落脚本 | **主数据完全留在本地 `data/`**，挂载目录与主库物理隔离 |

---

## 🔄 工作原理与通信链路

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/architecture-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./assets/architecture.svg" />
    <img src="./assets/architecture.svg" alt="NekoPaper 通信链路与协作架构" width="100%" />
  </picture>
</p>

### `relay-folder/` 单向隔离协议

为了让 Gemini Desktop 的读写既高效又绝对安全，挂载目录被严格划分为三个职责单一的子目录，并与你的主数据目录（`data/`）彻底物理隔离：

| 目录 | 写入方 | 约束与保障 |
| :--- | :--- | :--- |
| `relay-folder/to_gemini/` | NekoPaper 守护进程 | 先写临时文件再 `rename` **原子落盘** `turn_bundle.md`，头部自带 YAML `turn_nonce` |
| `relay-folder/from_gemini/` | Gemini Desktop (`Task`) | 每轮一次性写入全新不可变文件 `out_<nonce>.md` 并回写 `turn_nonce`；聊天框仅回一行极简回执，不刷屏 |
| `relay-folder/archive/` | NekoPaper 守护进程 | 校验 `turn_nonce` 幂等入库后自动移入归档，**全程零删除**，随时可追溯原始回包 |

> [!NOTE]
> 守护进程在配置挂载路径时会自动校验并拦截两类高危路径：**① 包含或位于主数据目录 `data/` 内的路径**（防止误改主库）；**② OneDrive / Google Drive / iCloud / Dropbox / 坚果云等云同步目录**（防止云盘异步文件锁破坏原子写入与 `turn_nonce` 校验）。

---

## ✨ 核心特性一览

| 维度 | 能力亮点 |
| :--- | :--- |
| **全栈自包含架构** | 单仓库集成 React 前端、SillyTavern 核心运行时与 Windows 原生窗口桥接，独立运行与构建 |
| **MUJI 暖米白纸感窗口** | 独立配置目录的 Chrome `--app` 窗口 + `#f5f2eb` 中性暖纸主题 + Win32 DWM 标题栏同步着色；启动自动磁吸贴靠 Gemini 桌面端 |
| **SillyTavern 全栈兼容** | V2/V3 PNG & JSON 角色卡（含原地无损更新）、MB 级超大预设分片导入、外部与**内嵌世界书**单条编辑、三层正则、QuickJS WASM EJS、MVU（含 Zod）、`TavernHelper` 与 CSP 安全前端美化 `iframe` 沙箱 |
| **精准上下文与长程续航** | `scanLorebooks()` 尊重 `scanDepth` / `tokenBudget`；滑动窗口近期楼层 + 早期全量 `<memory_summary>`；内置标签保护型文本预处理与轻量排版校准填充；长会话一键生成「新窗续写引导包」 |
| **开箱即用 Skill 体系** | 仓库内置可上传的 `generated-skills/tavern-rp-writer/`（及单文件兜底版 `tavern-rp-writer-single/SKILL.md`），支持面板一键重新导出与内容哈希漂移检测 |
| **局域网手机伴侣 PWA** | 支持同局域网扫码 / 8 位配对码直连，ChaCha20-Poly1305 端到端加密，手机浏览器即可沉浸阅读与发话续写 |
| **工程级可靠性保障** | WAL 崩溃恢复状态机、`turn_nonce` 幂等去重、零删除归档、滚动状态快照、冲突全局热键提醒、`RP / OOC` 双模式闸门 |

### 📖 1. MUJI 暖米白纸感独立桌面窗口
- **专注阅读体验**：基于独立配置目录的 Chrome `--app` 窗口（自动回退 Edge），应用暖米白中性主题（`#f5f2eb`）并结合 Win32 DWM 同步着色标题栏，整体呈现克制柔和的纸面观感。
- **自动磁吸贴靠**：`npm start` 启动后自动识别 Gemini Desktop 窗口位置并磁吸贴靠在侧边，便于一边沉浸阅读一边观察 Task 执行进度。
- **精细排版与多人设**：自由调节页面缩放、正文字号、行距与版心宽度；支持新建与一键切换多玩家人设（Personas），从下一轮生效且不改动历史楼层。

### 🃏 2. SillyTavern 生态深度兼容
- **角色卡库与多周目存档**：导入标准 PNG（V2/V3）与 JSON 角色卡，支持原地无损更新卡面、设定与内嵌世界书并保留全部周目存档；支持导入 SillyTavern 标准 JSONL 聊天记录。
- **超大预设与完整世界书编辑**：内置请求分片重组机制，轻松导入 MB 级超大多段式预设；无论是外部世界书还是**角色卡内嵌世界书**，均支持单条精准读取、编辑与合并保存。
- **模板、变量与前端美化沙箱**：内置 QuickJS WASM 沙箱版 EJS 模板引擎、三层正则管线、MVU 状态树（RFC 6902 JSON Patch + Zod 校验运行时）、`TavernHelper` 常用脚本接口以及 CSP 隔离的前端美化 `iframe` 沙箱。

### 🧠 3. 精准上下文编译与长会话续航
- **精准动态装配**：编译管线接入 `scanLorebooks()` 与 `splitTurnsByRecentFloors()`，严格遵循每本世界书的 `scanDepth` / `tokenBudget` 与记忆窗口设置，动态组织近期对话与早期全量 `<memory_summary>`。
- **内置保护型预处理**：默认启用保护 Markdown 代码块及 `<update>` / `<style>` / `<script>` 等结构标签的文本预处理与轻量排版校准填充，开箱即用。
- **会话健康度与平滑换窗**：内置实时 Token 估算（默认阈值 `120,000`）与脏状态检测（回滚、编辑或切卡后自动提示），需要开启新对话时一键生成「新窗续写引导包」（附带 `@tavern-rp-writer`、完整角色设定与全量早期摘要），无缝续写不丢剧情。

### 📱 4. 局域网手机伴侣 PWA
- 在面板「设置 → 外部连接」中开启后，同一局域网下的手机扫码或输入 8 位配对码即可在浏览器中沉浸阅读正文、浏览角色卡/世界书/预设并直接发话续写。
- 通信全程采用 **ChaCha20-Poly1305 端到端加密**，守护进程在后台自动轮询拉取移动端消息并触发发送，实现桌面与移动端的顺畅接力。

### 🛡️ 5. 数据隔离与运行可靠性
- **主库隔离与云盘防护**：通信挂载目录与本地主数据目录（`data/`）强制物理隔离，并自动拦截常见云同步目录，防止误改主库或云盘文件锁干扰。
- **崩溃自愈与幂等归档**：发送管线配备 WAL（预写日志）异常恢复、`turn_nonce` 幂等防重复入库、长回复等待窗口以及 `.backups/` 滚动状态快照，保障多周目存档稳健可靠。

---

## 🚀 快速开始

### 环境要求
- **操作系统**：**Windows 11 24H2 及以上版本**（Gemini Desktop `Task` 模式的本地文件夹挂载功能明确要求 Windows 11 24H2+；同时原生窗口桥接、DWM 标题栏着色与自动磁吸依赖 Win32 API）
- **Node.js**：`>= 20`
- **浏览器**：Google Chrome（推荐，自动启用暖米白纸感主题；无 Chrome 时自动回退至 Microsoft Edge）
- **AI 客户端**：**Gemini Desktop App**（需个人 Google 账号登录，并处于支持 `Task` 模式、`Skills` 与本地文件夹挂载的可用地区）

### 四步开玩

#### 第 1 步：克隆仓库并安装依赖
```powershell
git clone https://github.com/chuangliulzy/NekoPaper.git
cd NekoPaper
npm install
```

#### 第 2 步：一键启动 NekoPaper
```powershell
npm start
```
启动器会自动：
1. 拉起本地守护进程（`127.0.0.1:19876`）；
2. 打开独立配置目录的 MUJI 暖米白纸感 Chrome `--app` 窗口并着色标题栏；
3. 自动磁吸贴靠到当前打开的 Gemini Desktop 窗口旁。

#### 第 3 步：上传 Skill 到 Gemini Desktop
仓库内已经直接备好了可上传的成品 Skill：
- **推荐（文件夹上传）**：在 Gemini Desktop 的 **Skills → Upload skill** 中直接拖入仓库里的 **`generated-skills/tavern-rp-writer/`** 文件夹；
- **兜底（单文件上传）**：如果拖拽文件夹时遇到校验波动，直接上传 **`generated-skills/tavern-rp-writer-single/SKILL.md`** 单个文件即可。

> [!IMPORTANT]
> Gemini Desktop 的 **Upload skill** 接收的是**文件夹**或**单个 `SKILL.md` 文件**，**不要**直接上传 `.zip` 压缩包。后续你在 NekoPaper 右上角「Skill」面板里调整过选项或角色摘要后，点 **「导出文件夹（推荐）」** 重新覆盖上传即可。

#### 第 4 步：挂载通信目录并开始演绎
1. 仓库已预置好空的 **`relay-folder/`** 目录结构（内含 `to_gemini/`、`from_gemini/`、`archive/`），无需手动新建。你可以在 NekoPaper 面板的 **「⋯ → 传输与目录」** 中点 **「复制路径」** 一键复制本机 `relay-folder/` 绝对路径（确保仓库位于纯本地磁盘，而非 OneDrive 等云盘同步目录内）。
2. 在 Gemini Desktop 切换到 **`Task`** 模式，打开 **`Connected folders`**，直接粘贴路径或选中项目根目录下的 **`relay-folder/`** 完成挂载。
3. 在 NekoPaper 面板导入你的角色卡、预设与世界书，在输入框发话后，NekoPaper 会自动打包 `turn_bundle.md` 并通过原生桥接触发 `@tavern-rp-writer`，几秒后沉浸正文就会自动回传落盘并渲染在纸面阅读器中。

---

## 🧰 常用脚本

```powershell
npm start                # 启动守护进程 + 打开暖米白窗口 + 自动磁吸对齐 Gemini
npm run daemon           # 仅启动后台守护进程
npm run build:ui         # 编译 React 前端 src/ui/ → dist/ui/index.html
npm test                 # 运行全量单元测试（node --test tests/*.test.mjs）
npm run test:daemon      # 运行守护进程核心测试
npm run skill:export     # 重新生成 Skill 成品包到 generated-skills/
npm run build:win-bridge # 重新编译 Windows 原生窗口桥接器 native/GeminiWinBridge.cs → bin/
```

---

## 📁 项目目录结构

| 路径 | 用途说明 | 纳入 Git |
| :--- | :--- | :---: |
| `src/ui/` | 独立 React + Vite 阅读器前端源码 | ✅ |
| `src/core/` | 角色卡、预设、世界书、MVU、EJS、正则与记忆核心模块 | ✅ |
| `src/daemon/` | 本地守护进程、编译链、文件通道、WAL 状态机与桥接客户端 | ✅ |
| `src/ui-host/` | 独立桌面壳层注入脚本、样式与图标 | ✅ |
| `src/skills/` | Skill 写作预设模板、安全清洗与打包器 | ✅ |
| `generated-skills/` | 开箱即可上传 Gemini Desktop 的 Skill 成品（不含 `.zip`） | ✅ |
| `vendor/tavern-dist/` | 自包含编译后核心运行时模块 | ✅ |
| `dist/ui/index.html` | 预编译单文件前端产物 | ✅ |
| `native/` · `bin/` | C# Windows UIA 窗口桥接源码与预编译可执行文件 | ✅ |
| `assets/` | NekoPaper 品牌图标与架构图资源 | ✅ |
| `tests/` | 守护进程、提示词转换与 Skill 打包单元测试 | ✅ |
| `data/` | 本地运行数据目录（仓库仅留空目录骨架，内部角色卡、存档与配置不入库） | 仅空目录 |
| `relay-folder/` | 与 Gemini Desktop `Connected folders` 通信目录（仓库预置空目录骨架，克隆后可直接挂载） | 仅空目录 |

---

## ⚠️ 使用说明与边界声明

- **纯本地官方客户端协作工具**：NekoPaper 是独立运行于用户本机的互动小说排版、角色卡解析、世界书检索、状态追踪与多周目存档管理伴侣，通过 Gemini Desktop 官方提供的 `Skills` 与 `Connected folders` 协作，**不包含任何客户端二进制修改、内存注入、网络抓包、API 反向代理或登录凭据抽取行为**。
- **用户内容与合规责任**：本仓库不内置任何第三方角色卡、完整商业预设或外部世界书数据。请确保导入的本地创作资产合法合规，并自觉遵守 **Google Gemini 服务条款**，保持正常合理的人类互动创作节奏。

---

## 🙏 致谢与生态参考

衷心感谢 [**FACK-ANTHROPEEC/Tavern-In-AGY**](https://github.com/FACK-ANTHROPEEC/Tavern-In-AGY) 带来的直接灵感、出色的架构探索与丰富的 SillyTavern 兼容实践——没有它在 Antigravity 上的珠玉在前，就不会有 NekoPaper 在 Gemini Desktop 上的这次移植与延伸。

同时向以下开放标准与社区生态致敬：
- **SillyTavern** — 角色卡（V2/V3）、多段预设、世界书与正则数据格式规范
- **MagVarUpdate (MVU)** — 基于 RFC 6902 JSON Patch 的剧情状态变量机制
- **ST-Prompt-Template (EJS)** — 动态世界书与提示词模板规范
- **JS-Slash-Runner (`TavernHelper`)** — 酒馆前端互动脚本与美化卡兼容生态
