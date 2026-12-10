# Antigravity 浏览器与上传手册

本手册补充 Antigravity 默认内置 `browser` subagent 在操作 `partner.steamgames.com` 时的会话保持、沙箱文件暂存与外部浏览器 MCP 切换规范。

## 1. 内置 `browser` subagent 委托与会话复用

1. **明确目标与完成条件**：调用 `invoke_subagent`（`TypeName: "browser"`）时，给出清晰的目标 URL（如 `https://partner.steamgames.com/apps/landing/<appid>`）、必须核对的 App ID / 机构名称与 PartnerID（优先取自 `resolve-apps.mjs` 输出的 `partner` 字段）、只读或保存草稿边界以及需要回传的字段值。
2. **登录与 Steam Guard 处理（关键）**：
   - 若页面跳转到登录页、Steam Guard 令牌验证或人机验证，要求 `browser` subagent **立即暂停并回报需要登录**，禁止让 subagent 尝试绕过任何验证。
   - 请用户在内置浏览器面板亲自完成 Valve 官方登录与验证。
   - 用户确认登录后，**必须使用 `send_message` 唤醒刚才暂停的同一个 `conversationId`** 继续执行，保留当前浏览器标签页和 Steamworks 登录 Cookie。**严禁**为此重新调用 `invoke_subagent`，也不要在中途 `kill` 该子代理。
3. **同站点连续任务复用**：同一会话内对相同 App 或同站点连续页面操作时，优先通过 `send_message` 复用当前空闲的 `browser` subagent，避免频繁重建会话丢失上下文。

## 2. 沙箱图片与素材上传暂存规则（关键）

Antigravity 内置 `browser` subagent 运行在文件沙箱中，**无法直接读取工作区或任意本地路径下的文件**。上传商店宣传图、库资产或「关于此游戏」图片变体时，必须先由主 Agent 完成暂存：

1. **上传前暂存路径**：将待上传图片复制到当前对话 Artifact 目录下的 `browser_sandbox/uploads/<单段文件名>`（例如 `<Artifact Directory>/browser_sandbox/uploads/capsule_zh_cn.png`），文件名中不得包含子目录斜杠。
2. **指令传参方式**：向 `browser` subagent 下达上传任务时，**只传裸文件名 `<filename>`**（如 `capsule_zh_cn.png`），供其在上传控件中使用 `setInputFiles` 或 `fileChooser.setFiles` 选择。注意 `uploads/` 目录中的文件不可通过 `read_file` 读取。
3. **生命周期与跨回合重置**：`browser_sandbox/uploads/` 会在跨域名跳转或 `browser` subagent 回合结束时自动清空。若中途因登录暂停或分多轮上传，恢复执行前需重新检查并复制所需文件到 `uploads/`。

## 3. 视觉参考图与设计稿比对

需要让 `browser` subagent 在浏览器中对比设计稿、文字排版裁切效果或语言预览图时：

1. 主 Agent 先将参考图复制到 `<Artifact Directory>/browser_sandbox/references/<单段文件名>`。
2. 将该完整路径传给 `browser` subagent，指示其通过 `read_file` 查看后再对照页面渲染结果汇报差异。

## 4. 证据核验、外部 MCP 切换与常见异常恢复

1. **结合宿主事实核验**：仅采信宿主随 `browser` subagent 一同注入的 `BROWSER_HOST_FACTS`（验证访问域名确实为 `partner.steamgames.com` 且未发生未察觉重定向或拦截）与重新加载页面后读取到的真实字段文本；不要将单次接口成功提示或推测当成已保存事实。
2. **切换外部浏览器 MCP（如 Chrome DevTools）**：
   - 仅当用户本机已安装并启用对应 MCP，且明确希望复用日常 Chrome 中的 Steamworks 会话时使用。
   - 遵守外部工具自身权限与授权边界；禁止私自通过命令行扫描端口或探测未配置服务来绕过浏览器交互。
3. **常见异常恢复**：
   - **登录态失效或机构不匹配**：立即停止写入操作，优先对照 `resolve-apps.mjs` 解析出的 `partner`（`id` / `name`）核对页面右上角当前所属机构，提醒用户完成登录或确认切换至正确机构后再恢复；若临时切换了机构，操作收尾时按任务要求切回原机构并汇报最终机构状态。
   - **保存超时或编辑器未退场**：不要盲目重复点击保存或提交整张表单；先刷新或重开原编辑页回读实际已持久化的字段，再仅针对确实缺失的字段按原授权补交。
   - **上传控件无响应或预览仍显示旧图**：检查文件是否仍在 `browser_sandbox/uploads/`、文件名是否为单段、图片格式与像素尺寸是否符合 Steamworks 要求，并在等待图片后台处理完成后重新打开正文图片库及预览页回读确认。
