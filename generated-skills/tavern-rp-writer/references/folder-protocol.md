<desktop_folder_protocol name="桌面端可选挂载目录协议">
# 桌面端可选挂载目录协议（Desktop-Only Opt-in）

> **平台说明（重要）**：本协议**仅限 Gemini Desktop App（Windows / macOS）** 的 `Task` 模式 + `Connected folders`（已连接文件夹）能力下生效。
> 若你当前位于 **Gemini Web 浏览器版** 或 **纯聊天 Mode C 模式**，请忽略本目录读写流程，直接在聊天窗口中按《酒馆输出结构契约》完整输出本轮内容即可（Web/纯聊天模式不支持也不需要挂载本地文件夹）。

## 目录结构（只读输入 + 只增输出）

```text
<已挂载的投影目录>/
├─ to_gemini/
│  └─ turn_bundle.md          # 本地守护进程原子写入的本轮唯一输入包（含 turn_nonce）
├─ from_gemini/
│  └─ out_<turn_nonce>.md     # Gemini 一次性写入的本轮不可变输出文件
└─ archive/                   # 由本地守护进程维护，模型无需访问或修改
```

## 单轮协作流程（4 步）

1. **读取输入包**：只读取 `to_gemini/turn_bundle.md`，从顶部 YAML frontmatter 中确认本轮的 `turn_nonce`（例如 `20261226-ab12cd34`）。
2. **完整创作**：依据本 Skill 的写作预设与 `turn_bundle.md` 中的角色、世界观、近期楼层与本轮玩家行动进行创作。
3. **一次写入不可变输出**：将本轮完整内容写入 `from_gemini/out_<turn_nonce>.md`，开头附带 minimal frontmatter：
   ```markdown
   ---
   turn_nonce: <原样回写 turn_bundle.md 中的 turn_nonce>
   ---

   （此处放置完整正文及 <wave_options> / <memory_summary> / 可选 <update>）
   ```
4. **单行短回执**：文件写入成功后，在 Gemini 聊天框仅回复一行简短回执，例如：
   `已写入 from_gemini/out_<turn_nonce>.md`
   （避免在聊天框重复粘贴长篇正文，便于 Companion 侧边栏安静接管阅读体验。）

## 文件安全与整洁约定
- 每次只创建与当前 `turn_nonce` 对应的**新文件** `from_gemini/out_<turn_nonce>.md`。
- 保持 `to_gemini/`、`archive/` 与过往的 `from_gemini/out_*.md` 维持原样，无需修改、移动或删除任何其他文件。
- 若发现 `turn_bundle.md` 缺失或 `turn_nonce` 与用户口令不一致，请先停下并在聊天框简短提示用户刷新本轮输入包。
</desktop_folder_protocol>
