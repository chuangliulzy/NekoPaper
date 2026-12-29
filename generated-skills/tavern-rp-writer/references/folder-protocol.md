<desktop_folder_protocol name="桌面端可选挂载目录协议">
# 桌面端可选挂载目录协议（Desktop-Only Opt-in）

> **平台说明（重要）**：本协议**仅限 Gemini Desktop App（Windows / macOS）** 的 `Task` 模式 + `Connected folders`（已连接文件夹）能力下生效。
> 若你当前位于 **Gemini Web 浏览器版** 或 **纯聊天 Mode C 模式**，请忽略本目录读写流程，直接在聊天窗口中按《酒馆输出结构契约》完整输出本轮内容即可（Web/纯聊天模式不支持也不需要挂载本地文件夹）。

## 目录结构（无截断分片输入 + 只增输出）

```text
<已挂载的投影目录>/
├─ to_gemini/
│  ├─ turn_<turn_nonce>_part01.md   # 本轮分片 1（≤ 28 KB，含 turn_nonce 与 part_files 清单）
│  ├─ turn_<turn_nonce>_part02.md   # 本轮分片 2（按需自动切分，每份末尾含 4 位核验码）
│  └─ turn_<turn_nonce>_partNN.md
└─ from_gemini/
   └─ out_<turn_nonce>.md           # Gemini 一次性写入的本轮不可变输出文件（打回重试时写 _r1.md）
（历史归档由本地守护进程私下存放在挂载目录外，模型无需访问或修改）
```

## 单轮协作流程（4 步）

1. **全分片完整读取**：每轮**必须按顺序完整读取全部 `part01.md` 至 `partNN.md`**（每份 ≤ 28 KB，单次读取不会截断，可直接并行打开）。**严禁跳读中间分片，严禁使用 `grep`/`findstr`/`tail`/`head` 或脚本抽取核验码**。
2. **完整创作并收集核验码**：依据本 Skill 的写作预设与全部输入分片中的角色、预设、世界书、近期楼层与本轮玩家行动进行创作，同时收集每份分片最末尾的 **4 位一次性核验码**。
3. **带核验码一次写入不可变输出**：将本轮完整内容写入 `from_gemini/out_<turn_nonce>.md`，开头附带 minimal frontmatter：
   ```markdown
   ---
   turn_nonce: "<原样回写输入包中的 turn_nonce>"
   parts_read: "<按分片顺序用 - 连接全部 4 位核验码，如 K7M2-P9Q4-W3X8>"
   ---

   （此处放置完整正文及 <wave_options> / <memory_summary> / 可选 <update>）
   ```
   > 守护进程会对 `parts_read` 进行硬核验：漏片或填错将被拒绝入库，并触发补读重试（此时请补读缺失分片并写入新文件 `from_gemini/out_<turn_nonce>_r1.md`）。
4. **单行短回执**：文件写入成功后，在 Gemini 聊天框仅回复一行简短回执，例如：
   `已写入 out_<turn_nonce>.md`
   （避免在聊天框重复粘贴长篇正文，便于 Companion 侧边栏安静接管阅读体验。）

## 文件安全与整洁约定
- 每次只创建与当前 `turn_nonce` 对应的**新文件** `from_gemini/out_<turn_nonce>.md`（或补读重试文件 `out_<turn_nonce>_r1.md`）。
- 保持 `to_gemini/` 与过往的 `from_gemini/out_*.md` 维持原样，无需修改、移动或删除任何其他文件。
- 若发现本轮输入分片缺失或 `turn_nonce` 与用户口令不一致，请先停下并在聊天框简短提示用户刷新本轮输入包。
</desktop_folder_protocol>
