/// <reference types="@raycast/api">

/* 🚧 🚧 🚧
 * This file is auto-generated from the extension's manifest.
 * Do not modify manually. Instead, update the `package.json` file.
 * 🚧 🚧 🚧 */

/* eslint-disable @typescript-eslint/ban-types */

type ExtensionPreferences = {
  /** DSH 本地服务地址 - DeepSeek Harness 桌面端 Web 服务地址（设置页/启动日志中的端口） */
  "baseUrl": string,
  /** 默认工作区路径 - 留空时自动读取 ~/.dsh/storages/workspace.json 的默认工作区 */
  "workspacePath": string,
  /** 显示所有工作区的会话 - 关闭时只显示默认工作区的会话 */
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

