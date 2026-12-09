import { Action, ActionPanel, Form, Icon, showToast, Toast, useNavigation } from "@raycast/api";
import { useEffect, useRef, useState } from "react";
import {
  friendlyModelName,
  friendlyRouteModel,
  getModelCatalog,
  getSessionModel,
  selectSessionModel,
  sendPrompt,
  type ModelCatalog,
  type ModelSelection,
} from "./dsh/api";

export interface ComposeViewProps {
  /** Target session; required for the direct-send path (omitted by the new-chat flow). */
  sessionId?: string;
  sessionTitle?: string;
  /** The session's current model — the composer defaults to it and never switches unless the user changes the dropdown. */
  initialModel?: ModelSelection;
  /** Called after the prompt has been admitted to the DSH session. */
  onSent?: () => void;
  /** Pop this form automatically after a successful send (default true). */
  autoPop?: boolean;
  /** Custom send path (new-chat lazy create); receives text and the chosen model. */
  onSend?: (text: string, model?: ModelSelection) => Promise<void> | void;
  /** Notify the host view that the session model was switched. */
  onModelSelected?: (selection: ModelSelection) => void;
}

const modelKey = (provider: string, model: string) => provider + "::" + model;

function selectionFromKey(catalog: ModelCatalog | null, key: string): ModelSelection | undefined {
  const sep = key.indexOf("::");
  if (sep <= 0) return undefined;
  const provider = key.slice(0, sep);
  const model = key.slice(sep + 2);
  const group = catalog?.groups.find((g) => g.id === provider);
  const found = group?.models.find((m) => m.id === model);
  if (group && found) return { provider: group.id, model: found.id };
  return undefined;
}

/** Message composer with a controlled model dropdown that preserves the session model. */
export function ComposeView({
  sessionId,
  sessionTitle,
  initialModel,
  onSent,
  autoPop = true,
  onSend,
  onModelSelected,
}: ComposeViewProps) {
  const { pop } = useNavigation();
  const [isLoading, setIsLoading] = useState(false);
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null);
  // The model a historical session must keep unless the user explicitly changes
  // it. Seeded from the prop for instant display, then corrected from the live
  // projection so a stale list/ChatView value cannot set the wrong default.
  const [baselineModel, setBaselineModel] = useState<ModelSelection | undefined>(initialModel);
  const [selectedModel, setSelectedModel] = useState<ModelSelection | undefined>(initialModel);
  const [sessionModelLoaded, setSessionModelLoaded] = useState(false);
  const modelTouched = useRef(false);

  // Load the catalog of selectable models; new chats default to the host default.
  useEffect(() => {
    let cancelled = false;
    getModelCatalog()
      .then((c) => {
        if (cancelled) return;
        setCatalog(c);
        setSelectedModel((prev) => prev ?? c.default);
      })
      .catch(() => {
        // Model dropdown is optional; sending still works with the host default.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // For an existing session, fetch its authoritative current model on mount.
  useEffect(() => {
    if (onSend || !sessionId) return;
    let cancelled = false;
    getSessionModel(sessionId)
      .then((fresh) => {
        if (cancelled || !fresh || modelTouched.current) return;
        setBaselineModel(fresh);
        setSelectedModel(fresh);
        onModelSelected?.(fresh);
      })
      .catch(() => {
        // Keep the prop-provided model on failure.
      })
      .finally(() => {
        if (!cancelled) setSessionModelLoaded(true);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  // Mount the dropdown only once the authoritative default is known, so its
  // uncontrolled defaultValue is the session's real current model (Raycast
  // configures defaultValue once per lifecycle and does not follow later
  // external value changes).
  const dropdownReady = !!catalog && (!!onSend || !sessionId || sessionModelLoaded);
  const selectedKey = selectedModel ? modelKey(selectedModel.provider, selectedModel.model) : undefined;
  const currentInCatalog =
    selectedModel &&
    catalog?.groups.some(
      (g) => g.id === selectedModel.provider && g.models.some((m) => m.id === selectedModel.model),
    );
  const isBaseline =
    !!baselineModel &&
    !!selectedModel &&
    selectedModel.provider === baselineModel.provider &&
    selectedModel.model === baselineModel.model;

  function handleModelChange(key: string) {
    if (key === selectedKey) return;
    modelTouched.current = true;
    const resolved = selectionFromKey(catalog, key);
    if (resolved) {
      setSelectedModel(resolved);
    } else if (baselineModel && key === modelKey(baselineModel.provider, baselineModel.model)) {
      setSelectedModel(baselineModel);
    }
  }

  async function handleSubmit(values: { message: string }) {
    const text = values.message.trim();
    if (!text) {
      await showToast({ style: Toast.Style.Failure, title: "请输入消息内容" });
      return;
    }
    setIsLoading(true);
    try {
      if (onSend) {
        await onSend(text, selectedModel);
      } else {
        if (!sessionId) throw new Error("缺少目标会话 ID");
        // Only call selectModel when the user actually changed the dropdown away
        // from the session's existing model; otherwise the historical session
        // keeps its old model untouched.
        if (baselineModel && selectedModel && !isBaseline) {
          const selected = await selectSessionModel(sessionId, selectedModel);
          onModelSelected?.(selected);
        }
        await sendPrompt(sessionId, text);
      }
      await showToast({
        style: Toast.Style.Success,
        title: "已发送到 DeepSeek Harness",
        message: sessionTitle || sessionId?.slice(5, 13) || undefined,
      });
      onSent?.();
      setIsLoading(false);
      if (autoPop) pop();
    } catch (error) {
      setIsLoading(false);
      await showToast({
        style: Toast.Style.Failure,
        title: "发送失败",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return (
    <Form
      isLoading={isLoading}
      actions={
        <ActionPanel>
          <Action.SubmitForm title="发送到 DSH 工作区" icon={Icon.ArrowRight} onSubmit={handleSubmit} />
        </ActionPanel>
      }
    >
      <Form.Description title="目标会话" text={sessionTitle || sessionId || "新建会话（发送时创建）"} />
      {dropdownReady && selectedKey && catalog ? (
        <Form.Dropdown
          id="model"
          title="模型"
          defaultValue={selectedKey}
          onChange={handleModelChange}
          placeholder="选择模型"
        >
          {catalog.groups.map((group) => (
            <Form.Dropdown.Section key={group.id} title={group.name}>
              {group.models.map((m) => {
                const isSessionModel =
                  baselineModel?.provider === group.id && baselineModel?.model === m.id;
                const isDefault = catalog.default.provider === group.id && catalog.default.model === m.id;
                const suffix = isSessionModel ? "（当前会话）" : isDefault ? "（默认）" : "";
                return (
                  <Form.Dropdown.Item
                    key={modelKey(group.id, m.id)}
                    value={modelKey(group.id, m.id)}
                    title={friendlyModelName(m) + suffix}
                  />
                );
              })}
            </Form.Dropdown.Section>
          ))}
          {selectedModel && !currentInCatalog ? (
            <Form.Dropdown.Section title="当前会话模型（目录外）">
              <Form.Dropdown.Item
                value={modelKey(selectedModel.provider, selectedModel.model)}
                title={friendlyRouteModel(selectedModel.model) + "（当前会话）"}
              />
            </Form.Dropdown.Section>
          ) : null}
        </Form.Dropdown>
      ) : (
        <Form.Dropdown id="model-loading" title="模型" defaultValue="loading">
          <Form.Dropdown.Item value="loading" title="正在读取当前模型…" />
        </Form.Dropdown>
      )}
      <Form.TextArea
        id="message"
        title="消息"
        placeholder="输入要发给 DeepSeek Harness 的内容…"
        autoFocus
        enableMarkdown={false}
      />
      <Form.Description text="历史会话默认沿用它当前的模型；在「模型」里主动切换后，才会对该会话后续消息生效。" />
    </Form>
  );
}
