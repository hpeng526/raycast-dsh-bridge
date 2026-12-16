/// <reference types="@raycast/api">

/* 🚧 🚧 🚧
 * This file is auto-generated from the extension's manifest.
 * Do not modify manually. Instead, update the `package.json` file.
 * 🚧 🚧 🚧 */

/* eslint-disable @typescript-eslint/ban-types */

type ExtensionPreferences = {
  /** DSH 本地服务地址 - 留空则自动发现 DSH 端口（DSH 每次重启端口可能变化）；仅在自动发现失败时手动填写，例如 http://127.0.0.1:50019 */
  "baseUrl": string,
  /** 默认工作区路径 - 留空时自动读取 ~/.dsh/storages/workspace.json 的默认工作区 */
  "workspacePath": string,
  /** 显示所有工作区的会话 - 关闭时只显示默认工作区的会话；开启时其他工作区的会话列在「其他工作区」分区 */
  "showAllWorkspaces": boolean
}

/** Preferences accessible in all the extension's commands */
declare type Preferences = ExtensionPreferences

declare namespace Preferences {
  /** Preferences accessible in the `sessions` command */
  export type Sessions = ExtensionPreferences & {}
  /** Preferences accessible in the `new-chat` command */
  export type NewChat = ExtensionPreferences & {}
}

declare namespace Arguments {
  /** Arguments passed to the `sessions` command */
  export type Sessions = {}
  /** Arguments passed to the `new-chat` command */
  export type NewChat = {}
}

