<desktop_folder_protocol name="桌面端可选挂载目录协议">
# 桌面端可选挂载目录协议（Desktop-Only Opt-in）

> **平台说明（重要）**：本协议**仅限 Gemini Desktop App（Windows / macOS）** 的 `Task` 模式 + `Connected folders`（已连接文件夹）能力下生效。
> 若你当前位于 **Gemini Web 浏览器版** 或 **纯聊天 Mode C 模式**，请忽略本目录读写流程，直接在聊天窗口中按《酒馆输出结构契约》完整输出本轮内容即可（Web/纯聊天模式不支持也不需要挂载本地文件夹）。

## 目录结构（无截断分片输入 + 只增输出）

```text
<已挂载的投影目录>/
├─ to_gemini/
│  ├─ turn_<turn_nonce>_part01.md   # 本轮分片 1（≤ 44 KB / ≤ 780 行，含 turn_nonce 与 part_files 清单）
│  ├─ turn_<turn_nonce>_part02.md   # 本轮分片 2（严格低于 800 行上限，可选末尾 2 位核验码）
│  └─ turn_<turn_nonce>_partNN.md
└─ from_gemini/
   └─ out_<turn_nonce>.md           # Gemini 一次性写入的本轮不可变输出文件（打回重试时写 _r1.md）
（历史归档由本地守护进程私下存放在挂载目录外，模型无需访问或修改）
```

## 单轮协作流程（4 步）

1. **按顺序逐份完整读取**：每轮**必须按 `part01.md` → `partNN.md` 顺序逐份完整读取全部 N 份文件**（每份 ≤ 44 KB / ≤ 780 行，单次读取不会截断）。**不要并行或乱序读取**（以保证上下文严格按时间线进入），**严禁跳读中间分片，严禁使用 `grep`/`findstr`/`tail`/`head` 或脚本抽取**。
2. **完整创作（按需收集核验码）**：依据本 Skill 的写作预设与全部输入分片中的角色、预设、世界书、近期楼层与本轮玩家行动进行创作。**仅当本轮分片末尾明确带有「核验码」时**，收集每份末尾的 **2 位一次性短核验码**。
3. **一次性写入不可变输出**：将本轮完整内容写入 `from_gemini/out_<turn_nonce>.md`：
   - **当分片末尾带有「核验码」时**（用户开启了核验码开关），开头附带：
     ```markdown
     ---
     turn_nonce: "<原样回写输入包中的 turn_nonce>"
     parts_read: "<按分片顺序用 - 连接全部 2 位核验码，如 A7-K3-P9-M2>"
     ---

     （此处放置完整正文及 <wave_options> / <memory_summary> / 可选 <update>）
     ```
     > 守护进程会对 `parts_read` 进行硬核验：漏片或填错将被拒绝入库，并触发补读重试（此时请按顺序补读缺失分片并写入新文件 `from_gemini/out_<turn_nonce>_r1.md`）。
   - **当分片末尾不含「核验码」时**（默认极速模式），**不要寻找、填写或编造 `parts_read`**，开头仅保留：
     ```markdown
     ---
     turn_nonce: "<原样回写输入包中的 turn_nonce>"
     ---

     （此处放置完整正文及 <wave_options> / <memory_summary> / 可选 <update>）
     ```
4. **单行短回执**：文件写入成功后，在 Gemini 聊天框仅回复一行简短回执，例如：
   `已写入 out_<turn_nonce>.md`
   （避免在聊天框重复粘贴长篇正文，便于 Companion 侧边栏安静接管阅读体验。）

## 文件安全与整洁约定
- 每次只创建与当前 `turn_nonce` 对应的**新文件** `from_gemini/out_<turn_nonce>.md`（或补读重试文件 `out_<turn_nonce>_r1.md`）。
- 保持 `to_gemini/` 与过往的 `from_gemini/out_*.md` 维持原样，无需修改、移动或删除任何其他文件。
- 若发现本轮输入分片缺失或 `turn_nonce` 与用户口令不一致，请先停下并在聊天框简短提示用户刷新本轮输入包。
</desktop_folder_protocol>
