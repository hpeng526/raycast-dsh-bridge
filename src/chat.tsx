import {
  Action,
  ActionPanel,
  Color,
  Icon,
  List,
  Toast,
  open,
  showToast,
} from "@raycast/api";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  cancelSession,
  getHistory,
  isHistorySettled,
  friendlyRouteModel,
  type ChatTurn,
  type HistoryPage,
  type ModelSelection,
} from "./dsh/api";
import { formatClock, timeAgo, turnMarkdown } from "./dsh/format";
import { ComposeView } from "./compose";
import { ModelPicker } from "./model-picker";
import { TranscriptView } from "./transcript";

export interface ChatViewProps {
  sessionId: string;
  title?: string;
  model?: string;
  modelProvider?: string;
  running?: boolean;
  initialPending?: boolean;
}

/**
 * Turn-based master-detail browser for one DSH session. The list selects the
 * latest turn by default (Raycast scrolls the selected row into view), and
 * polling keeps following the newest turn until the user picks an older one.
 */
export function ChatView({
  sessionId,
  title,
  model,
  modelProvider,
  running = false,
  initialPending = false,
}: ChatViewProps) {
  const [history, setHistory] = useState<HistoryPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(Boolean(initialPending || running));
  const [modelSelection, setModelSelection] = useState<ModelSelection | undefined>(
    model && modelProvider ? { provider: modelProvider, model } : undefined,
  );
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const followLatest = useRef(true);
  const inflight = useRef(false);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;

  const refresh = useCallback(async () => {
    if (inflight.current) return;
    inflight.current = true;
    try {
      const page = await getHistory(sessionId, 120);
      setHistory(page);
      setError(null);
      const latest = page.turns[page.turns.length - 1];
      if (latest && followLatest.current) setSelectedId(latest.key);
      if (pendingRef.current && isHistorySettled(page)) {
        setPending(false);
        await showToast({ style: Toast.Style.Success, title: "DSH 回复完成" });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      inflight.current = false;
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const interval = setInterval(() => {
      void refresh();
    }, pending ? 1500 : 4000);
    return () => clearInterval(interval);
  }, [refresh, pending]);

  function handleSelectionChange(id: string | null | undefined) {
    if (!id) return;
    setSelectedId(id);
    const turns = history?.turns ?? [];
    const latestKey = turns[turns.length - 1]?.key;
    followLatest.current = id === latestKey;
  }

  function goLatest() {
    followLatest.current = true;
    const key = history?.turns[history.turns.length - 1]?.key;
    if (key) setSelectedId(key);
  }

  async function handleCancel() {
    try {
      await cancelSession(sessionId);
      await showToast({ style: Toast.Style.Animated, title: "已请求停止生成" });
      void refresh();
    } catch (e) {
      await showToast({
        style: Toast.Style.Failure,
        title: "停止失败",
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }

  if (error && !history) {
    return (
      <List navigationTitle={title || "DSH 对话"}>
        <List.EmptyView
          icon={Icon.ExclamationMark}
          title="无法读取 DSH 对话"
          description={error}
          actions={
            <ActionPanel>
              <Action title="重试" icon={Icon.ArrowClockwise} onAction={() => void refresh()} />
              <Action title="打开 DeepSeek Harness" icon={Icon.AppWindow} onAction={() => void open("dsh://open")} />
            </ActionPanel>
          }
        />
      </List>
    );
  }

  const turns: ChatTurn[] = history?.turns ?? [];
  const lastKey = turns[turns.length - 1]?.key;
  const selectedTurn = turns.find((t) => t.key === selectedId) ?? turns[turns.length - 1];
  const currentModelText = modelSelection
    ? friendlyRouteModel(modelSelection.model)
    : model
      ? friendlyRouteModel(model)
      : undefined;

  return (
    <List
      isLoading={loading && !history}
      isShowingDetail
      filtering
      searchBarPlaceholder="搜索这一会话的对话…"
      navigationTitle={title || "DSH 对话"}
      selectedItemId={selectedId}
      onSelectionChange={handleSelectionChange}
    >
      {turns.map((turn, index) => {
        const isLast = turn.key === lastKey;
        const turnPending = isLast && pending;
        const accessories = [
          turnPending ? { tag: { value: "生成中", color: Color.Green } } : null,
          turn.toolCalls > 0 ? { icon: Icon.ComputerChip, text: String(turn.toolCalls) } : null,
        ].filter(Boolean) as List.Item.Props["accessories"];
        return (
          <List.Item
            key={turn.key}
            id={turn.key}
            icon={turn.user ? { source: Icon.SpeechBubble, tintColor: "#4D6BFE" } : { source: Icon.Checkmark, tintColor: Color.Green }}
            title={turn.user?.text ? turn.user.text.replace(/\s+/g, " ").slice(0, 120) : "（助手回复）"}
            subtitle={timeAgo(turn.time)}
            keywords={[turn.user?.text ?? "", turn.assistant?.text ?? ""]}
            accessories={accessories}
            detail={
              <List.Item.Detail
                markdown={turnMarkdown(turn, turnPending)}
                metadata={
                  <List.Item.Detail.Metadata>
                    <List.Item.Detail.Metadata.Label title="会话" text={title || "未命名对话"} />
                    <List.Item.Detail.Metadata.Label
                      title="状态"
                      text={turnPending ? "正在生成…" : "空闲"}
                      icon={turnPending ? Icon.Clock : Icon.Checkmark}
                    />
                    {currentModelText ? (
                      <List.Item.Detail.Metadata.Label title="模型" text={currentModelText} />
                    ) : null}
                    <List.Item.Detail.Metadata.Separator />
                    <List.Item.Detail.Metadata.Label title="轮次" text={"第 " + (turn.turn || index + 1) + " 轮"} />
                    <List.Item.Detail.Metadata.Label title="时间" text={formatClock(turn.time)} />
                    {turn.toolCalls > 0 ? (
                      <List.Item.Detail.Metadata.Label title="工具调用" text={String(turn.toolCalls)} />
                    ) : null}
                    <List.Item.Detail.Metadata.Separator />
                    <List.Item.Detail.Metadata.Label title="Session ID" text={sessionId} />
                  </List.Item.Detail.Metadata>
                }
              />
            }
            actions={
              <ActionPanel>
                <Action.Push
                  title="发送消息继续对话"
                  icon={Icon.Message}
                  shortcut={{ modifiers: ["cmd"], key: "n" }}
                  target={
                    <ComposeView
                      sessionId={sessionId}
                      sessionTitle={title}
                      initialModel={modelSelection}
                      onModelSelected={setModelSelection}
                      onSent={() => {
                        setPending(true);
                        followLatest.current = true;
                        void refresh();
                      }}
                    />
                  }
                />
                <Action.Push
                  title="连续对话视图（整段 Markdown）"
                  icon={Icon.Document}
                  target={
                    <TranscriptView
                      sessionId={sessionId}
                      title={title}
                      model={model}
                      modelProvider={modelProvider}
                      running={running}
                      initialPending={pending}
                    />
                  }
                />
                <Action.Push
                  title="选择模型"
                  icon={Icon.ComputerChip}
                  shortcut={{ modifiers: ["cmd"], key: "m" }}
                  target={<ModelPicker sessionId={sessionId} current={modelSelection} onSelected={setModelSelection} />}
                />
                {turnPending ? (
                  <Action title="停止生成" icon={Icon.Stop} onAction={() => void handleCancel()} />
                ) : null}
                <Action title="回到最新一轮" icon={Icon.ArrowDownCircle} onAction={goLatest} />
                <Action
                  title="刷新历史"
                  icon={Icon.ArrowClockwise}
                  shortcut={{ modifiers: ["cmd"], key: "r" }}
                  onAction={() => void refresh()}
                />
                <Action.CopyToClipboard title="复制本轮对话" content={turnMarkdown(turn, false)} />
                <Action.CopyToClipboard title="复制 Session ID" content={sessionId} />
                <Action
                  title="在 DeepSeek Harness 桌面端打开"
                  icon={Icon.AppWindow}
                  onAction={() => void open("dsh://open")}
                />
              </ActionPanel>
            }
          />
        );
      })}
      {turns.length === 0 && !loading ? (
        <List.EmptyView
          icon={Icon.SpeechBubble}
          title="这个会话还没有消息"
          description="按 ⌘N 发送第一条消息，内容会桥接到 DeepSeek Harness 工作区。"
          actions={
            <ActionPanel>
              <Action.Push
                title="发送消息"
                icon={Icon.Message}
                target={
                  <ComposeView
                    sessionId={sessionId}
                    sessionTitle={title}
                    initialModel={modelSelection}
                    onModelSelected={setModelSelection}
                    onSent={() => {
                      setPending(true);
                      followLatest.current = true;
                      void refresh();
                    }}
                  />
                }
              />
            </ActionPanel>
          }
        />
      ) : null}
    </List>
  );
}
