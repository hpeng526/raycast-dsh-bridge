import {
  Action,
  ActionPanel,
  Color,
  Icon,
  List,
  Toast,
  showToast,
  useNavigation,
} from "@raycast/api";
import { useEffect, useState } from "react";
import {
  friendlyModelName,
  getModelCatalog,
  selectSessionModel,
  type ModelCatalog,
  type ModelCatalogModel,
  type ModelProviderGroup,
  type ModelSelection,
} from "./dsh/api";

export interface ModelPickerProps {
  sessionId: string;
  /** Current session selection, used to mark the active row. */
  current?: ModelSelection;
  /** Called after a successful switch (e.g. to update the host ChatView). */
  onSelected?: (selection: ModelSelection) => void;
}

/** Grouped provider/model picker for one DSH session, with reasoning effort. */
export function ModelPicker({ sessionId, current, onSelected }: ModelPickerProps) {
  const { pop } = useNavigation();
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      setCatalog(await getModelCatalog());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function apply(group: ModelProviderGroup, model: ModelCatalogModel, reasoningEffort?: string) {
    setApplying(true);
    try {
      const selected = await selectSessionModel(sessionId, {
        provider: group.id,
        model: model.id,
        ...(reasoningEffort ? { reasoningEffort } : {}),
      });
      await showToast({
        style: Toast.Style.Success,
        title: "模型已切换",
        message: friendlyModelName(model) + (reasoningEffort ? " · 推理 " + reasoningEffort : ""),
      });
      onSelected?.(selected);
      pop();
    } catch (e) {
      setApplying(false);
      await showToast({
        style: Toast.Style.Failure,
        title: "切换模型失败",
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }

  if (error && !catalog) {
    return (
      <List navigationTitle="选择模型">
        <List.EmptyView
          icon={Icon.ExclamationMark}
          title="无法读取模型目录"
          description={error}
          actions={
            <ActionPanel>
              <Action title="重试" icon={Icon.ArrowClockwise} onAction={() => void load()} />
            </ActionPanel>
          }
        />
      </List>
    );
  }

  return (
    <List
      isLoading={loading || applying}
      searchBarPlaceholder="搜索模型…"
      filtering
      navigationTitle="选择模型"
    >
      <List.Section title="操作">
        <List.Item
          icon={{ source: Icon.ArrowClockwise }}
          title="刷新模型目录"
          actions={
            <ActionPanel>
              <Action title="刷新" icon={Icon.ArrowClockwise} onAction={() => void load()} />
            </ActionPanel>
          }
        />
      </List.Section>

      {catalog?.groups.map((group) => (
        <List.Section key={group.id} title={group.name + " · " + group.models.length + " 个模型"}>
          {group.models.map((model) => {
            const isCurrent = current?.provider === group.id && current?.model === model.id;
            const efforts = model.reasoning?.efforts ?? [];
            const shortName = friendlyModelName(model);
            const accessories = [
              isCurrent ? { tag: { value: "当前", color: Color.Green } } : null,
              efforts.length > 0 ? { icon: Icon.Gauge, text: efforts.length + " 档推理" } : null,
            ].filter(Boolean) as List.Item.Props["accessories"];
            return (
              <List.Item
                key={group.id + "/" + model.id}
                icon={{ source: Icon.ComputerChip, tintColor: isCurrent ? Color.Green : "#4D6BFE" }}
                title={shortName}
                subtitle={model.description || (shortName !== model.id ? model.id : undefined)}
                keywords={[model.id, group.name, group.id, ...efforts.map((e) => e.id)]}
                accessories={accessories}
                actions={
                  <ActionPanel>
                    <Action
                      title={isCurrent ? "重新选择此模型" : "使用此模型"}
                      icon={Icon.Check}
                      onAction={() => void apply(group, model)}
                    />
                    {efforts.length > 0 ? (
                      <ActionPanel.Submenu title="选择推理强度" icon={Icon.Gauge}>
                        <Action title="默认强度" onAction={() => void apply(group, model)} />
                        {efforts.map((effort) => (
                          <Action
                            key={effort.id}
                            title={effort.name + (effort.description ? " — " + effort.description : "")}
                            onAction={() => void apply(group, model, effort.id)}
                          />
                        ))}
                      </ActionPanel.Submenu>
                    ) : null}
                    <Action.CopyToClipboard title="复制模型 ID" content={model.id} />
                  </ActionPanel>
                }
              />
            );
          })}
        </List.Section>
      ))}

      {catalog?.failures && catalog.failures.length > 0 ? (
        <List.Section title={"不可用的提供方 · " + catalog.failures.length}>
          {catalog.failures.map((failure) => (
            <List.Item
              key={failure.id}
              icon={Icon.ExclamationMark}
              title={failure.name}
              subtitle={failure.message}
            />
          ))}
        </List.Section>
      ) : null}
    </List>
  );
}
