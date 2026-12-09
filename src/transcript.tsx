import { Action, ActionPanel, Detail, Icon, Toast, open, showToast } from "@raycast/api";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  cancelSession,
  friendlyRouteModel,
  getHistory,
  isHistorySettled,
  type HistoryPage,
  type ModelSelection,
} from "./dsh/api";
import { transcriptTurnsMarkdown } from "./dsh/format";
import { ComposeView } from "./compose";
import { ModelPicker } from "./model-picker";

export interface TranscriptViewProps {
  sessionId: string;
  title?: string;
  model?: string;
  modelProvider?: string;
  running?: boolean;
  initialPending?: boolean;
}

/**
 * Continuous Markdown transcript of one session. Raycast's Detail has no
 * programmatic scroll, so it defaults to newest-first (latest turn at top,
 * visible on open); the user can toggle chronological order.
 */
export function TranscriptView({
  sessionId,
  title,
  model,
  modelProvider,
  running = false,
  initialPending = false,
}: TranscriptViewProps) {
  const [history, setHistory] = useState<HistoryPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(Boolean(initialPending || running));
  const [newestFirst, setNewestFirst] = useState(true);
  const [modelSelection, setModelSelection] = useState<ModelSelection | undefined>(
    model && modelProvider ? { provider: modelProvider, model } : undefined,
  );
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

  const turns = history?.turns ?? [];
  const markdown = history ? transcriptTurnsMarkdown(turns, newestFirst, pending) : "";
  const currentModelText = modelSelection
    ? friendlyRouteModel(modelSelection.model)
    : model
      ? friendlyRouteModel(model)
      : undefined;

  if (error && !history) {
    return (
      <Detail
        navigationTitle={title || "DSH 连续对话"}
        markdown={"**无法读取 DSH 对话**\n\n" + error}
        actions={
          <ActionPanel>
            <Action title="重试" icon={Icon.ArrowClockwise} onAction={() => void refresh()} />
            <Action title="打开 DeepSeek Harness" icon={Icon.AppWindow} onAction={() => void open("dsh://open")} />
          </ActionPanel>
        }
      />
    );
  }

  return (
    <Detail
      isLoading={loading && !history}
      navigationTitle={title || "DSH 连续对话"}
      markdown={markdown || "正在读取对话…"}
      metadata={
        <Detail.Metadata>
          <Detail.Metadata.Label title="会话" text={title || "未命名对话"} />
          <Detail.Metadata.Label title="排序" text={newestFirst ? "最新优先" : "时间正序"} />
          <Detail.Metadata.Label
            title="状态"
            text={pending ? "正在生成…" : "空闲"}
            icon={pending ? Icon.Clock : Icon.Checkmark}
          />
          {currentModelText ? <Detail.Metadata.Label title="模型" text={currentModelText} /> : null}
          <Detail.Metadata.Separator />
          <Detail.Metadata.Label title="Session ID" text={sessionId} />
        </Detail.Metadata>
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
                  void refresh();
                }}
              />
            }
          />
          <Action.Push
            title="选择模型"
            icon={Icon.ComputerChip}
            shortcut={{ modifiers: ["cmd"], key: "m" }}
            target={<ModelPicker sessionId={sessionId} current={modelSelection} onSelected={setModelSelection} />}
          />
          <Action
            title={newestFirst ? "切换为时间正序" : "切换为最新优先"}
            icon={Icon.ArrowDownCircle}
            onAction={() => setNewestFirst((v) => !v)}
          />
          {pending ? <Action title="停止生成" icon={Icon.Stop} onAction={() => void handleCancel()} /> : null}
          <Action
            title="刷新"
            icon={Icon.ArrowClockwise}
            shortcut={{ modifiers: ["cmd"], key: "r" }}
            onAction={() => void refresh()}
          />
          <Action.CopyToClipboard
            title="复制完整对话 Markdown"
            content={history ? transcriptTurnsMarkdown(turns, false, false) : ""}
          />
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
}
