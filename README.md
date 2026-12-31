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
- **静态底盘进 Skill**：核心写作守则、输出结构契约（正文 / 选项 / 记忆摘要 / MVU 更新）以及自适应挂载目录读写协议，只需上传一次 `generated-skills/tavern-rp-writer/` 即可稳定常驻，保持角色无关与协议自适应，切换角色卡或开关核验码均无需重传；
- **动态上下文走顺序分片 `to_gemini/turn_<nonce>_part01..NN.md`**：每轮都会调整开关的角色卡设定、超大风格预设、实时触发的世界书词条与近期对话窗口，由本地守护进程按无截断上限（`≤ 44 KB / ≤ 780 行`）编译写入，**不塞进 Skill 重复吃 Token，也不用每次改预设就重传 Skill**。

### 2. 为什么走本地文件读写，而不是传统的 PG 反代？
相比搭建或接入各种正统 PG 反代方案，通过 `Connected folders` 在本机完成 `to_gemini/turn_<nonce>_part01..NN.md` → `from_gemini/out_<nonce>.md` 的文件读写协作，带来了三个肉眼可见的优势：
- **近乎零延迟的收发体验**：上下文打包与结果落盘全部发生在本地文件系统，彻底绕开了传统 PG 反代带来的额外网络跳转、中间层转换与转发排队延迟；
- **直连最原生、最根本的 Gemini 模型**：不经过第三方中转封装，原汁原味体验桌面端原生模型能力；
- **充分释放 Gemini 桌面端的使用额度**：无需额外维护反代通道或消耗外部高价 API，稳稳用上桌面端充沛的原生额度。

### 3. 顺序无截断分片 + `Task` 模式多步调用
由于每轮都会动态编译当前生效的角色卡、完整风格预设、实时触发的世界书与近期楼层，**每轮都必须完整读取全部文件，才能保证预设全部持续起作用，并确保你随时修改预设或世界书后的改动立刻生效**。

针对 Gemini Desktop 单次读文件约 `800 行 / 46 KB` 的上限，NekoPaper 会将每轮完整上下文按 **`≤ 44 KB / ≤ 780 行`** 自动切分为严格按时间线排布的顺序分片（`part01..partNN`，智能回溯断点与相邻合片，严格扣除头尾元数据预算），配合 `Task` 模式的原生多步工具调用按序逐份完整读取。同时，为了解决 **`Task` 任务下模型偶尔偷懒只读头尾、跳过中间分片**的问题，NekoPaper 提供了**可选的 2 位短核验码开关**：开启后每片末尾附带 2 位短码，守护进程做硬核验并在漏读时自动打回补读；默认关闭以省去「整理验证码」思考耗时，若某轮发现模型有漏读倾向，在面板中一键开启即可。

### 4. 全栈自包含的轻量化独立架构
NekoPaper 采用单仓库自包含设计，内置独立 React 前端源码（`src/ui/`）、单文件构建流程（`npm run build:ui`）、核心运行时（`vendor/tavern-dist/`）以及 C# 编写的 Windows 原生窗口桥接器（`bin/gemini-win-bridge.exe`）。界面与管线均围绕 Gemini Desktop 桌面端协作场景精简设计，结构清晰，开箱即用且便于二次开发。

### 方案直观对比

| 对比维度 | 传统 PG 反代方案 | NekoPaper（Gemini Desktop `Task` + `Skills`） |
| :--- | :--- | :--- |
| **模型链路** | 需经过反代/网关转发，存在额外中转延迟 | **直连原生 Gemini 桌面端**，本地文件收发几乎零延迟 |
| **常驻提示词注入** | 依赖每次全量拼装或已暂停的 Gems | **Skills 一次上传稳定常驻** + 动态设定每轮按需编译 |
| **截断与重发** | 受单次一次性输入/输出受限影响，容易反复截断并多次重发 | **`≤ 44 KB / ≤ 780 行` 顺序无截断分片** + `Task` 多步调用（可选 2 位核验码硬兜底） |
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
| `relay-folder/to_gemini/` | NekoPaper 守护进程 | 先写临时文件再 `rename` **原子落盘**顺序分片 `turn_<nonce>_part01..NN.md`（`≤ 44 KB / ≤ 780 行`，智能回溯断点与相邻合片；可选 2 位短核验码，默认关闭）；每轮开始自动将旧分片轮转出挂载目录 |
| `relay-folder/from_gemini/` | Gemini Desktop (`Task`) | 每轮一次性写入全新不可变文件 `out_<nonce>.md`（开启核验码并触发补读重试时写 `out_<nonce>_r1.md`）；守护进程带 **`350ms` 写入稳定检查**，防止文件尚在落盘时被提前读走；聊天框仅回一行极简回执 |
| `data/relay-archive/`（挂载目录外） | NekoPaper 守护进程 | 校验 `turn_nonce`（及可选 `parts_read`）幂等入库后，将历史输入/输出私下归档到挂载目录**之外**，**全程零删除**，同时保持 `relay-folder/` 极简轻快，避免 Windows 11 24H2+ `Connected folders` 句柄抖动 |

> [!NOTE]
> 守护进程在配置挂载路径时会自动校验并拦截两类高危路径：**① 包含或位于主数据目录 `data/` 内的路径**（防止误改主库）；**② OneDrive / Google Drive / iCloud / Dropbox / 坚果云等云同步目录**（防止云盘异步文件锁破坏原子写入与 `turn_nonce` 校验）。
>
> 如果 Gemini 桌面端已挂载目录却出现读取不到文件或权限异常，建议将挂载目录改到**简短的纯英文/无空格本地路径**（如 `D:\relay-folder`）并重新挂载，通常可立即解决。

---

## ✨ 核心特性一览

| 维度 | 能力亮点 |
| :--- | :--- |
| **全栈自包含架构** | 单仓库集成 React 前端、SillyTavern 核心运行时与 Windows 原生窗口桥接，独立运行与构建 |
| **无印手账白独立窗口** | 默认 **`muji-white`（无印手账白）** 纸感主题，独立配置目录的 Chrome / Edge `--app` 窗口（严禁误吸日常浏览窗口）+ Win32 DWM 标题栏着色 + 自动磁吸对齐 Gemini 桌面端并记住手动调整的窗口尺寸 |
| **静默后台触发输入** | Gemini **最小化**时走 `background-uia-minimized`（`ValuePattern` + `ScrollItemPattern` + `InvokePattern`），**零弹窗、零抢焦点、零剪贴板/鼠标改动**；非最小化在后台时走 `no-raise` 保持 Z-order 不上浮；自动处理闲置页面刷新恢复 |
| **SillyTavern 全栈兼容** | V2/V3 PNG & JSON 角色卡（含原地无损更新）、MB 级超大预设分片导入、外部与**内嵌世界书**单条编辑、三层正则与当前生效正则总控窗口、QuickJS WASM EJS、按角色卡/存档位严格隔离的 MVU 与基础状态栏（含 Zod 与一键重置/清空）、`TavernHelper`（严格过滤已禁用脚本）与 CSP 安全前端美化 `iframe` 沙箱 |
| **顺序分片与长程续航** | `≤ 44 KB / ≤ 780 行` 顺序无截断分片 + 可选 2 位短核验码开关（默认关闭）；`scanLorebooks()` 尊重 `scanDepth` / `tokenBudget`；滑动窗口近期楼层 + 早期全量 `<memory_summary>`；长会话一键生成「新窗续写引导包」 |
| **自适应纯净 Skill 体系** | 仓库内置可上传的 `generated-skills/tavern-rp-writer/`（及单文件兜底版 `tavern-rp-writer-single/SKILL.md`）；**角色无关、协议自适应**，按本轮分片是否带核验码自动切换，换卡或切开关无需重传 |
| **极速局域网手机伴侣 PWA** | 同局域网扫码 / 8 位配对码直连，**Gzip-Before-Encrypt** ChaCha20-Poly1305 端到端加密（原生 OpenSSL + 10×13-bit 浏览器 Poly1305）、ETag `304` 缓存与增量脚本哈希省略；支持 **Bark / ntfy / Webhook** 后台完成推送（隐私模式、自动跟踪回跳地址与 iOS 切回重连） |
| **工程级可靠性保障** | WAL 崩溃恢复状态机、`turn_nonce` 幂等去重、外部零删除归档、`350ms` 写入稳定检查、滚动状态快照、`RP / OOC` 双模式闸门 |

### 📖 1. 无印手账白独立窗口与静默后台触发
- **开箱即纸感**：默认采用 **`muji-white`（无印手账白）** 首帧主题，基于独立配置目录的 Chrome `--app` 窗口（自动回退 Edge，并严格过滤日常 Chrome/Edge 标签页窗口，永不误吸），启动禁用扩展同步弹窗并结合 Win32 DWM 同步着色标题栏。
- **真正安静的后台发送**：将 Gemini 桌面端保持**最小化**时，原生桥接会通过 `ValuePattern.SetValue` + `ScrollItemPattern.ScrollIntoView()` + `InvokePattern` 直接在后台完成写入与发送，**不弹出窗口、不抢焦点、不碰剪贴板与鼠标**；非最小化处于其他窗口后方时也会临时启用 `no-raise` 保护保持 Z-order 不上浮。
- **自动磁吸（可随时关闭）与精细排版**：`npm start` 启动后默认自动磁吸贴靠在 Gemini Desktop 窗口旁，并自动记住你手动拖拽调整的窗口尺寸；不需要贴靠时可随时在右上角 **「⋯ → 贴靠设置」** 中切换为 **「自由窗」**（也支持切换 `贴左侧` / `贴右侧`）。自由调节页面缩放、正文字号、行距与版心宽度，支持新建与一键切换多玩家人设（Personas）。

### 🃏 2. SillyTavern 生态深度兼容
- **角色卡库与多周目存档**：导入标准 PNG（V2/V3）与 JSON 角色卡，支持原地无损更新卡面、设定与内嵌世界书并保留全部周目存档；支持导入 SillyTavern 标准 JSONL 聊天记录。
- **超大预设与完整世界书编辑**：内置请求分片重组机制，轻松导入 MB 级超大多段式预设；无论是外部世界书还是**角色卡内嵌世界书**，均支持单条精准读取、编辑与合并保存。
- **模板、变量与前端美化沙箱**：内置 QuickJS WASM 沙箱版 EJS 模板引擎、三层正则管线与**当前生效正则总控窗口**（底部栏 `正则 X/Y` 入口，汇总全局 / 当前预设 / 当前角色卡，支持总开关、全局与分组一键全开全关、单条开关与行内编辑）、**按角色卡与存档位严格隔离的 MVU 状态树**（切卡/切存档/切开场白/回滚自动绑定还原，拦截过期写入并支持一键重置/清空）、`TavernHelper` 常用脚本接口以及 CSP 隔离的前端美化 `iframe` 沙箱。

### 🧠 3. 精准上下文编译与长会话续航
- **精准动态装配**：编译管线接入 `scanLorebooks()` 与 `splitTurnsByRecentFloors()`，严格遵循每本世界书的 `scanDepth` / `tokenBudget` 与记忆窗口设置，动态组织近期对话与早期全量 `<memory_summary>`。
- **内置保护型预处理**：默认启用保护 Markdown 代码块及 `<update>` / `<style>` / `<script>` 等结构标签的文本预处理与轻量排版校准填充，开箱即用。
- **会话健康度与平滑换窗**：内置实时 Token 估算（默认阈值 `120,000`）与脏状态检测（回滚、编辑或切卡后自动提示），需要开启新对话时一键生成「新窗续写引导包」（附带 `@tavern-rp-writer`、完整角色设定与全量早期摘要），无缝续写不丢剧情。

### 📱 4. 极速局域网手机伴侣 PWA
- 在面板「设置 → 外部连接」中开启后，同一局域网下的手机扫码或输入 8 位配对码即可在浏览器中沉浸阅读正文、浏览角色卡/世界书/预设并直接发话续写。
- 通信全程采用 **Gzip-Before-Encrypt** 的 **ChaCha20-Poly1305 端到端加密**（服务端原生 OpenSSL、浏览器端无 `BigInt` 10×13-bit 精确 Poly1305），移除阻塞字体加载、支持 ETag `304` 缓存与正则脚本哈希增量省略，首屏与翻页响应大幅提速。
- 守护进程自动从异常残骸状态复位并轮询拉取移动端消息触发发送；请求内置超时重试与内联取消按钮，实现桌面与移动端的顺畅接力。
- **后台生成完成提醒与一键回跳**：内置零依赖 **Bark（iOS App Store 免费免签名）/ ntfy / 通用 Webhook** 推送通道（桌面端与已配对手机端均可在「状态与设置 → 外部连接」直接配置并测试），默认开启隐私模式（仅推角色名与楼层号，绝不外发正文）与「仅手机发起回合触发」；自动跟踪手机真实可达地址并在推送中附带无密钥回跳链接，切去刷其他 App 等电脑写完即可弹窗一键返回阅读（配套 iOS Safari 切回自动重连 SSE）。

### 🛡️ 5. 数据隔离、可选全读核验与运行可靠性
- **主库隔离与外部归档**：通信挂载目录与本地主数据目录（`data/`）强制物理隔离，历史分片与回复归档至挂载目录外的 `data/relay-archive/`，并自动拦截常见云同步目录。
- **可选 2 位全读核验码开关**：在「⋯ → 传输与挂载目录」中可随时切换 **`开启分片全读核验码（2 位短码，默认关闭）`**。关闭时彻底省去「整理验证码」思考耗时；开启后每片末尾附 2 位短核验码，漏读时自动打回补读一次（`out_<nonce>_r1.md`）并提供人工「仍采用 / 补读重试」横幅。
- **崩溃自愈与防误触发**：发送管线配备 WAL（预写日志）异常恢复、`turn_nonce` 幂等防重复入库、`350ms` 写入稳定检查、闲置页面刷新检测、防剪贴板回读死循环与 `.backups/` 滚动快照；前后端全链路严格过滤已禁用的助手脚本，杜绝透明遮罩误挡顶栏。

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
3. 自动磁吸贴靠到当前打开的 Gemini Desktop 窗口旁（如不需要磁吸，启动后可在右上角 **「⋯ → 贴靠设置」** 切换为 **「自由窗」** 关闭贴靠；在磁吸模式下手动调整窗口大小也会自动记住）。

#### 第 3 步：上传 Skill 到 Gemini Desktop
仓库内已经直接备好了可上传的成品 Skill：
- **推荐（文件夹上传）**：在 Gemini Desktop 的 **Skills → Upload skill** 中直接拖入仓库里的 **`generated-skills/tavern-rp-writer/`** 文件夹；
- **兜底（手动粘贴 `SKILL.md` + 上传其余文件）**：如果拖拽文件夹时遇到校验波动，可在 Gemini Desktop 中新建 Skill，**手动复制粘贴 `generated-skills/tavern-rp-writer/SKILL.md` 的正文内容，再上传 `generated-skills/tavern-rp-writer/references/` 下的其余 4 个参考文件**（`folder-protocol.md`、`output-contract.md`、`story-writer-enhanced.md`、`usage-guide.md`）。

> [!IMPORTANT]
> 后续仅在你在 NekoPaper 右上角「Skill」面板里调整过写作预设时才需要点 **「导出文件夹（推荐）」** 重新覆盖上传；**切换角色卡或在「传输与挂载目录」抽屉开关核验码均无需重新上传 Skill**。

#### 第 4 步：挂载通信目录并开始演绎
1. 仓库已预置好空的 **`relay-folder/`** 目录结构（内含 `to_gemini/`、`from_gemini/`、`archive/`），无需手动新建。你可以在 NekoPaper 面板的 **「⋯ → 传输与目录」** 中点 **「复制路径」** 一键复制本机 `relay-folder/` 绝对路径（确保仓库位于纯本地磁盘，而非 OneDrive 等云盘同步目录内）。
2. 在 Gemini Desktop 切换到 **`Task`** 模式，打开 **`Connected folders`**，直接粘贴路径或选中项目根目录下的 **`relay-folder/`** 完成挂载。**建议将 Gemini 桌面端保持最小化**，发送触发词时即可全程后台静默完成、完全不弹窗。
3. 在 NekoPaper 面板导入你的角色卡、预设与世界书，在输入框发话后，NekoPaper 会自动将上下文按 `≤ 44 KB / ≤ 780 行` 顺序分片写入 `to_gemini/turn_<nonce>_part01..NN.md`，并通过原生桥接静默触发 `@tavern-rp-writer`；回包落盘后自动校验入库并渲染在纸面阅读器中。

#### 可选进阶：手机后台推送提醒（iOS / Android）
在 **桌面端或已配对手机端** 进入 **「状态与设置 → 外部连接 → 手机后台推送提醒」** 开启后，手机发完消息即可切去其他 App 或锁屏，电脑写完自动弹窗并点击一键回跳阅读：
- **iOS（Bark）**：App Store 免费下载 **「Bark - 给你的手机发推送」**，允许通知后复制首页链接（`https://api.day.app/你的Key/`）粘贴保存并点测试即可。
- **Android（ntfy）**：安装开源 **`ntfy`** App 订阅一个随机私密主题，通道选 `ntfy` 填入 `https://ntfy.sh/你的主题名` 保存测试（无谷歌框架的国产机在 `ntfy` 中开启「即时投递」并允许后台运行）。
- **通用 Webhook**：向目标 URL 发送 JSON POST（含 `title / body / text / content / clickUrl`），便于对接自定义机器人或自动化工具。
- **默认省心项**：默认仅推角色名与楼层号（不外发正文）、仅手机发起回合触发；回跳地址留空即自动跟踪手机当前可达地址（不含 `#k=` 密钥）。

---

## 🧰 常用脚本

```powershell
npm start                # 启动守护进程 + 打开无印手账白窗口（优先 Chrome，自动回退 Edge）+ 自动磁吸
npm start -- --edge      # 显式指定用 Microsoft Edge 独立窗口启动
npm start -- --chrome    # 显式指定用 Google Chrome 独立窗口启动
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
- **账号隔离建议**：建议优先使用 **Google 家庭组成员账号**或独立专用小号登录 Gemini Desktop 进行尝试与游玩，与个人主力账号隔离，并避免多号轮换刷额度或对外共享访问。

---

## 🙏 致谢与生态参考

衷心感谢 [**FACK-ANTHROPEEC/Tavern-In-AGY**](https://github.com/FACK-ANTHROPEEC/Tavern-In-AGY) 带来的直接灵感、出色的架构探索与丰富的 SillyTavern 兼容实践——没有它在 Antigravity 上的珠玉在前，就不会有 NekoPaper 在 Gemini Desktop 上的这次移植与延伸。

同时向以下开放标准与社区生态致敬：
- **SillyTavern** — 角色卡（V2/V3）、多段预设、世界书与正则数据格式规范
- **MagVarUpdate (MVU)** — 基于 RFC 6902 JSON Patch 的剧情状态变量机制
- **ST-Prompt-Template (EJS)** — 动态世界书与提示词模板规范
- **JS-Slash-Runner (`TavernHelper`)** — 酒馆前端互动脚本与美化卡兼容生态

---

## 📄 开源协议

本项目以 **[Apache License 2.0](./LICENSE)** 开源发布。包含并修改自 [**FACK-ANTHROPEEC/Tavern-In-AGY**](https://github.com/FACK-ANTHROPEEC/Tavern-In-AGY)（Apache-2.0）的部分源码与核心运行时，上游版权保留与主要变更说明详见 **[NOTICE](./NOTICE)**。
