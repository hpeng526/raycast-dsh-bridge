import type { ChatTurn } from "./api";

export function timeAgo(timestamp: number): string {
  if (!timestamp) return "";
  const diff = Date.now() - timestamp;
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return "刚刚";
  if (diff < hour) return Math.floor(diff / minute) + " 分钟前";
  if (diff < day) return Math.floor(diff / hour) + " 小时前";
  if (diff < 7 * day) return Math.floor(diff / day) + " 天前";
  const date = new Date(timestamp);
  return date.toLocaleDateString("zh-CN", { month: "short", day: "numeric" });
}

export function formatClock(timestamp: number): string {
  if (!timestamp) return "";
  return new Date(timestamp).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Compact HH:MM chip shown beside each role line. */
export function formatHM(timestamp: number): string {
  if (!timestamp) return "";
  return new Date(timestamp).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

interface TranscriptMessage {
  role: string;
  text: string;
  time?: number;
  toolCalls?: number;
}

function roleLine(message: TranscriptMessage): string {
  const clock = formatHM(message.time ?? 0);
  const chip = clock ? "  `" + clock + "`" : "";
  if (message.role === "user") {
    return "**🧑 我**" + chip;
  }
  const toolNote =
    message.toolCalls && message.toolCalls > 0 ? "  _· 本轮 " + message.toolCalls + " 个工具调用_" : "";
  return "**🤖 DeepSeek Harness**" + chip + toolNote;
}

/**
 * Build the Markdown transcript rendered by the Raycast Detail view.
 * Raycast renders CommonMark with its native theme (no CSS/custom layout),
 * so the "chat look" comes from role lines, time chips, rules and emphasis.
 */
export function transcriptMarkdown(messages: TranscriptMessage[], pending: boolean): string {
  const blocks: string[] = [];
  for (const message of messages) {
    const body =
      message.role === "user"
        ? message.text
        : message.text.trim() || "_（助手正在执行工具调用，最终回复稍后出现…）_";
    blocks.push(roleLine(message) + "\n\n" + body);
  }
  if (pending) {
    blocks.push("**🤖 DeepSeek Harness**\n\n⏳ 正在 DeepSeek Harness 工作区中生成回复…");
  }
  return blocks.join("\n\n---\n\n");
}

/** Render one user+assistant turn for the master-detail turn view. */
export function turnMarkdown(turn: ChatTurn, pending: boolean): string {
  const sections: string[] = [];
  if (turn.user) {
    sections.push(roleLine(turn.user) + "\n\n" + turn.user.text);
  }
  if (turn.assistant) {
    const body = turn.assistant.text.trim() || "_（助手正在执行工具调用，最终回复稍后出现…）_";
    sections.push(roleLine(turn.assistant) + "\n\n" + body);
  } else if (pending) {
    sections.push("**🤖 DeepSeek Harness**\n\n⏳ 正在工作区中生成回复…");
  }
  return sections.join("\n\n---\n\n");
}

/** Full-session continuous transcript from turns; newest-first puts the latest turn on top. */
export function transcriptTurnsMarkdown(turns: ChatTurn[], newestFirst: boolean, pending: boolean): string {
  const lastKey = turns[turns.length - 1]?.key;
  const ordered = newestFirst ? [...turns].reverse() : turns;
  return ordered
    .map((turn) => turnMarkdown(turn, pending && turn.key === lastKey))
    .join("\n\n---\n\n");
}
