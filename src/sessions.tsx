import {
  Action,
  ActionPanel,
  Color,
  Icon,
  List,
  open,
  showToast,
  Toast,
} from "@raycast/api";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getDshConfig } from "./dsh/config";
import { listSessions, type DshSessionSummary } from "./dsh/api";
import { timeAgo } from "./dsh/format";
import { ChatView } from "./chat";
import { ComposeView } from "./compose";
import { ModelPicker } from "./model-picker";
import { NewChatFlow } from "./new-chat";

export default function SessionsCommand() {
  const config = useMemo(() => getDshConfig(), []);
  const [sessions, setSessions] = useState<DshSessionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const inflight = useRef(false);

  const load = useCallback(async () => {
    if (inflight.current) return;
    inflight.current = true;
    try {
      const items = await listSessions();
      setSessions(items);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      inflight.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, [load]);

  const defaultPath = config.workspacePath;
  // Blank sessions are empty transient sessions (created by the new-chat flow or
  // left over from cancelled composers); the DSH desktop sidebar hides them too.
  const nonBlank = sessions.filter((s) => !s.blank);
  const inDefault = nonBlank.filter((s) => !defaultPath || s.cwd === defaultPath);
  const inOther = nonBlank.filter((s) => defaultPath && s.cwd !== defaultPath);
  const defaultActive = inDefault.filter((s) => !s.archived);
  const defaultArchived = inDefault.filter((s) => s.archived);

  if (error && sessions.length === 0) {
    return (
      <List>
        <List.EmptyView
          icon={Icon.WifiDisabled}
          title="连不上 DeepSeek Harness"
          description={error + "\n\n请确认 DeepSeek Harness 桌面端已启动，并在扩展偏好中检查本地服务地址（默认 " + config.baseUrl + "）。"}
          actions={
            <ActionPanel>
              <Action title="重试" icon={Icon.ArrowClockwise} onAction={() => void load()} />
              <Action title="启动 / 打开 DeepSeek Harness" icon={Icon.AppWindow} onAction={() => void open("dsh://open")} />
              <Action.OpenInBrowser title="在浏览器打开 DSH 页面" url={config.baseUrl} />
            </ActionPanel>
          }
        />
      </List>
    );
  }

  return (
    <List isLoading={loading} searchBarPlaceholder="搜索 DSH 对话标题…" filtering>
      <List.Section title="操作">
        <List.Item
          icon={{ source: Icon.Plus, tintColor: Color.Blue }}
          title="发起新对话"
          subtitle="在默认工作区创建会话并发送消息"
          actions={
            <ActionPanel>
              <Action.Push title="新建 DSH 对话" icon={Icon.Plus} target={<NewChatFlow />} />
            </ActionPanel>
          }
        />
      </List.Section>

      <List.Section title={"当前工作区 · " + (defaultPath ? defaultPath.split("/").pop() : "默认") + "（" + defaultActive.length + "）"}>
        {defaultActive.map((session) => (
          <SessionRow key={session.sessionId} session={session} onChanged={load} />
        ))}
        {defaultActive.length === 0 && !loading ? (
          <List.Item icon={Icon.SpeechBubble} title="这个工作区还没有对话" subtitle="选择上方「发起新对话」开始" />
        ) : null}
      </List.Section>

      {defaultArchived.length > 0 ? (
        <List.Section title={"已归档（" + defaultArchived.length + "）"}>
          {defaultArchived.map((session) => (
            <SessionRow key={session.sessionId} session={session} onChanged={load} />
          ))}
        </List.Section>
      ) : null}

      {config.showAllWorkspaces && inOther.length > 0 ? (
        <List.Section title={"其他工作区（" + inOther.length + "）"}>
          {inOther.map((session) => (
            <SessionRow key={session.sessionId} session={session} onChanged={load} />
          ))}
        </List.Section>
      ) : null}
    </List>
  );
}

function SessionRow({ session, onChanged }: { session: DshSessionSummary; onChanged: () => Promise<void> | void }) {
  const title = session.title || "未命名对话";
  const modelShort = session.model ? session.model.split("/").pop() : undefined;
  const accessories: List.Item.Props["accessories"] = [
    session.running
      ? { tag: { value: "进行中", color: Color.Green } }
      : session.archived
        ? { tag: { value: "已归档", color: Color.SecondaryText } }
        : null,
    modelShort ? { icon: Icon.ComputerChip, tooltip: session.model, text: modelShort } : null,
    { text: timeAgo(session.updatedAt) },
  ].filter(Boolean) as List.Item.Props["accessories"];

  return (
    <List.Item
      icon={
        session.running
          ? { source: Icon.Clock, tintColor: Color.Green }
          : { source: Icon.SpeechBubble, tintColor: "#4D6BFE" }
      }
      title={title}
      subtitle={session.cwd ? session.cwd.split("/").slice(-2).join("/") : undefined}
      keywords={[session.sessionId, session.cwd, session.model ?? ""]}
      accessories={accessories}
      actions={
        <ActionPanel>
          <Action.Push
            title="查看对话历史"
            icon={Icon.SpeechBubble}
            target={
              <ChatView
                sessionId={session.sessionId}
                title={title}
                model={session.model}
                modelProvider={session.modelProvider}
                running={session.running}
              />
            }
          />
          <Action.Push
            title="选择模型"
            icon={Icon.ComputerChip}
            target={
              <ModelPicker
                sessionId={session.sessionId}
                current={
                  session.model && session.modelProvider
                    ? { provider: session.modelProvider, model: session.model }
                    : undefined
                }
              />
            }
          />
          <Action.Push
            title="发送消息继续对话"
            icon={Icon.Message}
            target={
              <ComposeView
                sessionId={session.sessionId}
                sessionTitle={title}
                initialModel={
                  session.model && session.modelProvider
                    ? { provider: session.modelProvider, model: session.model }
                    : undefined
                }
                onSent={() => {
                  void onChanged();
                  void showToast({ style: Toast.Style.Success, title: "消息已桥接到 DSH", message: title });
                }}
              />
            }
          />
          <Action.CopyToClipboard title="复制会话 ID" content={session.sessionId} />
          <Action
            title="在 DeepSeek Harness 桌面端打开"
            icon={Icon.AppWindow}
            onAction={() => void open("dsh://open")}
          />
        </ActionPanel>
      }
    />
  );
}
