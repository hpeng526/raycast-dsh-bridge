# DSH Bridge for Raycast

[![Build](https://github.com/hpeng526/raycast-dsh-bridge/actions/workflows/build.yml/badge.svg)](https://github.com/hpeng526/raycast-dsh-bridge/actions/workflows/build.yml)

![DSH Bridge 图标](assets/icon.png)

一个 [Raycast](https://www.raycast.com) 扩展，把 **DeepSeek Harness（DSH）桌面端**的工作区对话桥接进 Raycast。你可以在 Raycast 里浏览 DSH 工作区的全部会话、阅读完整历史、切换模型、发送新消息——全程不用离开键盘。消息由 DSH Agent 在同一个工作区中执行，因此 Raycast 与 DSH 桌面端看到的是完全相同的对话。

> 社区项目，与 DeepSeek / Raycast 无官方关联。

## 功能

- **对话历史**：默认列出所有工作区的会话，包含标题、相对时间、运行状态、模型与归档状态；支持按标题或内容搜索。
- **两种阅读模式**
  - *轮次列表*（默认）：Raycast 原生主从列表，打开时自动选中并滚动到**最新一轮**，右侧 Detail 展示该轮完整 Markdown。
  - *连续对话视图*：整段对话的 Markdown 视图，默认最新优先（Raycast 的 Detail 不支持程序化滚动到底），可一键切换最新优先 / 时间正序。
- **继续任意会话**：从任意会话发送消息；发送框的模型下拉默认选中该会话当前模型，只有你主动切换时才会调用模型接口。
- **发起新对话**：在默认工作区创建会话并发送第一条消息；会话在首次提交时才懒创建，仅打开命令不会产生空会话。
- **模型选择**：从实时 provider/model 目录中按厂商分组选择；支持推理强度（low / medium / high）的模型可单独设置。
- **实时刷新**：对话进行中每 1.5 秒轮询、空闲时每 4 秒；可停止当前回合、复制单轮或完整对话、复制 Session ID、通过 dsh://open 唤起 DSH 桌面端。
- **扩展内不需要 API Key**：复用本机 DSH 凭证存储，所有请求只走回环地址。

## 工作原理

DSH 桌面端会在本地启动一个 Web/RPC 服务，端口可能随重启变化。Web 客户端通过 HTTP 调用 Typert 风格的 JSON RPC：

    POST /api/<namespace>/<method>
    Content-Type: application/json

    { "type": "client-request", "rpcId": "...", "method": "session/list",
      "payload": { "args": { } } }

本扩展用到的主要端点：

| 端点 | 用途 |
| --- | --- |
| session/list | 列出会话及标题、投影、运行/归档状态 |
| session/projections | 获取会话权威的当前模型选择 |
| session/events | 按消息对齐的历史页（用户/助手/工具事件） |
| session/create | 在工作区中创建会话 |
| session/prompt | 向会话投递用户消息 |
| session/cancel | 停止当前回合 |
| models/catalog | 实时模型目录，旧版回退至 session/modelCatalog |
| session/selectModel | 选择模型（及可选推理强度） |
| workspace/archiveSession | 归档会话 |

### 鉴权

DSH 的 Web 服务用签名浏览器 Cookie 保护 /api。首次启动时，DSH 会在 ~/.dsh/.credentials.yaml 中生成持久的 HMAC-SHA256 签名密钥（记录 client-connection/browser-session）。本扩展在本机读取该密钥，为回环地址签发 v1 签名 Cookie——与 DSH Web 界面使用的是同一套机制。除 127.0.0.1 外不向任何地址发送数据，仓库中也不包含任何凭证。

默认工作区从 ~/.dsh/storages/workspace.json 解析；如有需要可在偏好设置中覆盖路径。

### 版本兼容性

以下版本分界来自上游源码标签。离线测试使用模拟响应，本次补丁尚未在真实 DSH 实例上运行验证。

- DSH 0.2.3-alpha.1 引入 Web 授权机制与配对页。扩展依次检查手动配置的本地 HTTP 端口、DeepSeek 进程端口、其余本地监听端口。验证依据为匹配请求的会话列表 RPC 响应、旧版 DSH 专属认证标记或 DSH 页面特征。通用状态码和登录提示不足以确认服务身份。请求不跟随重定向。
- DSH 0.2.3-alpha.4 将模型目录迁移至 `models/catalog`。仅在路由不存在（HTTP 404）或收到明确的方法不存在错误码时回退至 `session/modelCatalog`。鉴权、业务和网络错误不会触发旧接口回退。
- API 和页面探测各有 1.2 秒超时。通过验证的地址缓存 15 秒，连接失败后重新发现一次。未找到可验证的服务时，请检查桌面端是否运行和手动填写的地址是否有效。

## 环境要求

- macOS，且已安装并运行 **DeepSeek Harness 桌面端**（本地服务可访问）。
- [Raycast](https://www.raycast.com)（基于 @raycast/api 2.x 构建）。
- 仅在从源码构建/运行时需要 Node.js **≥ 22.22.2** 与 npm。

## 开发运行

    git clone git@github.com:hpeng526/raycast-dsh-bridge.git
    cd raycast-dsh-bridge
    npm install
    npm run dev

npm run dev 会执行 ray develop：Raycast 从本目录加载扩展，保存文件即热重载。两个命令会以 **DSH 对话历史** 和 **DSH 发起新对话** 出现在 Raycast 搜索中。

打开命令前请确保 DSH 桌面端正在运行。扩展会**自动发现 DSH 的临时端口**（每次重启 DSH 端口可能变化）；仅在自动发现失败时，才在 Raycast → Settings → Extensions → DSH Bridge → Preferences 中手动填写 **DSH 本地服务地址**。

## 离线检查

    npm test

编译 TypeScript 并运行 Node 测试。偏好设置、监听端口、认证和网络请求由测试替身提供，会话与模型变更仅保存在内存中。无需运行桌面端或连接模型服务。

## 构建安装包

    npm run bundle   # 生成 dsh-bridge.rayext
    npm run build    # 仅类型检查与构建
    npm run lint     # 校验 manifest 与源码

在公开版 Raycast 上，通过 *Import Extension* 导入 .rayext 压缩包可能仅限内部构建；本地使用推荐 npm run dev。也可以通过 *Import Extension* 的目录选择器导入编译后的扩展**文件夹**（解压后的 bundle，包含 package.json 与编译产物 sessions.js / new-chat.js）。

## 命令与快捷键

| 命令 | 说明 |
| --- | --- |
| **DSH 对话历史**（sessions） | 可搜索的会话列表；进入会话浏览轮次 |
| **DSH 发起新对话**（new-chat） | 在默认工作区创建新会话并发送第一条消息 |

会话内：

- **⌘N** — 打开消息发送框（模型下拉默认选中会话当前模型）
- **⌘M** — 打开模型选择器（含推理强度）
- **⌘R** — 刷新历史
- **⌘K** — 全部操作（复制轮次/完整对话/Session ID、停止生成、打开 DSH）

## 偏好设置

| 键 | 默认值 | 说明 |
| --- | --- | --- |
| baseUrl | 空（自动发现） | DSH 本地服务地址；留空自动发现变化的端口 |
| workspacePath | 空 | 覆盖默认工作区路径；留空则读取 ~/.dsh/storages/workspace.json |
| showAllWorkspaces | true | 其他工作区的会话单独分组，关闭后仅显示默认工作区 |

## 隐私与安全

- 所有网络流量均为回环地址（127.0.0.1）。
- 扩展仅在本机读取 ~/.dsh/.credentials.yaml（签名密钥）与 ~/.dsh/storages/workspace.json（工作区注册表）以及会话标题缓存。
- 无遥测、无分析、无第三方网络请求。
- 仓库不含任何密钥、个人路径或会话数据；离线测试位于 `tests/`，本机专用脚本与截图不提交。

## 目录结构

    src/
      dsh/
        auth.ts      # DSH Web 传输的本地 HMAC Cookie 签名
        config.ts    # 偏好设置与工作区注册表
        discovery.ts # 本地服务发现与已验证地址缓存
        rpc.ts       # Typert-over-Connection 一元 RPC 客户端
        api.ts       # 会话/历史/模型领域 API 与轮次分组
        format.ts    # Markdown 渲染（轮次 / 连续对话）
      sessions.tsx   # 命令：会话列表 + 轮次主从 ChatView
      new-chat.tsx   # 命令：新对话流程
      compose.tsx    # 带受控模型下拉的消息发送框
      model-picker.tsx
      transcript.tsx # 连续 Markdown 对话视图
    icon.png         # 扩展图标
    assets/icon.png  # 打包用图标资源

## 常见问题

- **无法连接 DeepSeek Harness** — 启动 DSH 桌面端并确认本地服务端口；必要时修改 baseUrl 偏好。
- **401 / 需要鉴权** — 先打开一次 DSH 桌面端以生成 ~/.dsh/.credentials.yaml；扩展会用其中的密钥签名 Cookie。
- **会话列表为空** — 检查 DSH 工作区路径是否与偏好/注册表一致；可开启“显示所有工作区”排查。
- **文件夹导入后提示 Missing executable** — 导入的文件夹需包含编译后的 sessions.js / new-chat.js（或直接在源码项目中运行 npm run dev）。

## 许可证

[MIT](LICENSE)
