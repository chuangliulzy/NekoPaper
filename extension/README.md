# Tavern Mode C — Gemini Web MV3 DOM-Relay 扩展

本扩展是 **Tavern Mode C** 的可选超轻量级 Chrome / Edge（Manifest V3）DOM 中继桥，用于在 `https://gemini.google.com/*` 网页端与本地 Mode C Daemon（默认 `http://127.0.0.1:19876`）之间双向传递消息。

> **重要说明：** **仅 Gemini 桌面端应用支持挂载文件夹（Folder Mounting）。** 本网页端扩展仅负责纯聊天 DOM 注入与回复回读，**不挂载本地文件夹**，也**不触碰系统剪贴板**。

---

## 设计原则与安全边界

1. **极致精简、严格符合 MV3 规范**：不包含 SidePanel 界面、不包含内联脚本、不加载任何远程 CDN（如 jsDelivr），不包含 `'unsafe-eval'`。
2. **纯 DOM 原生注入**：优先使用 `focus({ preventScroll: true })` + `document.execCommand('insertText', false, text)`（必要时回退合成 `InputEvent('input', { bubbles: true })`），**不抢占系统焦点、不破坏中文输入法（IME）、不覆盖剪贴板**。
3. **流式回复稳定检测**：使用 `MutationObserver` 监测「停止生成」按钮从出现到消失，并在文本连续稳定 **1.2 秒** 后再提取干净的 Markdown/纯文本回传。
4. **绕过操作检测（Desync）**：记录用户消息数量，若用户在 Gemini 网页端直接手动发消息绕过 Tavern Companion，自动向 Daemon 发送 `desync` 事件（`type: 'user_bypassed_companion'`）。
5. **严禁绕过验证**：若页面出现登录跳转、人机验证（reCAPTCHA / Turnstile / hCaptcha）或异常横幅，扩展会立即发送 `auth_or_check_required` 事件并**停止一切自动操作**，交由用户人工处理。

---

## 一、加载已解压扩展（Chrome / Edge）

### Chrome
1. 地址栏打开 `chrome://extensions`
2. 打开右上角 **开发者模式（Developer mode）**
3. 点击左上角 **加载已解压的扩展程序（Load unpacked）**
4. 选择目录：`Tavern-Gemini-Desktop/extension`

### Microsoft Edge
1. 地址栏打开 `edge://extensions`
2. 打开左下角 **开发人员模式（Developer mode）**
3. 点击 **加载解压缩的扩展（Load unpacked）**
4. 选择目录：`Tavern-Gemini-Desktop/extension`

> **提示：** 安装或更新扩展后，请**刷新**已打开的 `https://gemini.google.com/` 标签页，以便注入最新的 `content.js`。

---

## 二、与本地 Mode C Daemon 配对

1. 启动 Tavern Mode C Daemon（例如运行 `npm start` 或 `scripts/start-mode-c.ps1`）。
2. 在启动终端日志中复制本次运行生成的 **Bearer Token**（默认端口为 `19876`）。
3. 点击浏览器工具栏的 **Tavern Mode C 中继** 图标打开弹窗。
4. 填写：
   - **Daemon 端口**：`19876`（如修改过请填入实际端口）
   - **Bearer Token**：粘贴终端打印的令牌
5. 点击 **连接**。右上角状态点变为绿色 **已连接** 即配对成功。

---

## 三、弹窗快捷操作说明

- **探测 DOM（Probe DOM）**：检测当前 Gemini 页面上的输入框、发送按钮、停止按钮、新对话按钮、复制按钮、消息数量及是否出现验证横幅。
- **立即导入最新回复**：立即从当前 Gemini 页面提取最后一条模型回复，并发送到 `POST /api/ext/event`（`event: 'latest_reply'`）。
- **发送连通检查**：同时检查 Gemini 页面输入框就绪状态与 Daemon `/api/ext/event` 接口鉴权连通性。

---

## 四、支持的 Daemon 指令与事件

扩展后台 `background.js` 使用 `chrome.alarms` 保活，带指数退避重连机制（1s → 2s → 4s → 8s → 最大 15s），请求头附带 `Authorization: Bearer <token>`：

- 轮询指令：`GET http://127.0.0.1:<port>/api/ext/poll`
- 上报事件：`POST http://127.0.0.1:<port>/api/ext/event`

支持的指令：
- `probe` — 探测 DOM 选择器与消息数量
- `send_prompt` — DOM 原生注入并发送提示词，异步回传 `reply_ready` / `reply_progress` / `reply_error`
- `get_latest_reply` — 读取当前页面最后一条模型回复
- `new_chat` — 点击「新对话」按钮并重置绕过检测计数
- `stop_generation` — 停止当前等待并点击「停止生成」按钮
- `reload_selectors` — 热重载 `selectors.json`（或应用下发的临时覆盖规则）
- `test_check` — 轻量级页面与鉴权检查

主要上报事件：
- `reply_ready` / `reply_progress` / `reply_error` / `reply_canceled`
- `latest_reply`
- `desync`（`type: 'user_bypassed_companion'`）
- `auth_or_check_required`
- `command_result` / `command_error`

---

## 五、热更新选择器（`selectors.json`）

`selectors.json` 已内置 **EN / ZH-CN / ZH-TW** 多语言回退选择器。如果 Gemini 网页前端更新导致输入框或按钮未找到：
1. 编辑 `extension/selectors.json` 添加新的 CSS 选择器或提示词。
2. 刷新 Gemini 标签页（或在扩展管理页点击重新加载），无需重新打包或修改 `content.js`。

---

## 六、常见问题

- **提示“Gemini 标签页尚未加载扩展脚本”**：该标签页是在安装扩展前打开的，按 `F5` 刷新即可。
- **提示“鉴权失败 (HTTP 401/403)”**：Mode C Daemon 每次启动都会生成随机 Bearer Token，请在弹窗中粘贴最新令牌后重连。
- **提示“需要人工验证或登录”**：请在 Gemini 网页内自行完成登录或验证，扩展绝不会自动点击或绕过验证。
- **弹窗无法连接**：确认 Mode C Daemon 正在运行且端口与 `127.0.0.1:<port>` 一致；如需调试可点击「发送连通检查」。
