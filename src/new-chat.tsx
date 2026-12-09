import { useNavigation } from "@raycast/api";
import { createSession, selectSessionModel, sendPrompt, type ModelSelection } from "./dsh/api";
import { ChatView } from "./chat";
import { ComposeView } from "./compose";

/**
 * New-conversation flow. The session is created lazily on the first submit
 * (so merely opening the command leaves no blank session); the model chosen
 * in the composer dropdown is applied right after creation.
 */
export function NewChatFlow() {
  const { push } = useNavigation();

  return (
    <ComposeView
      sessionTitle="新对话"
      autoPop={false}
      onSend={async (text: string, model?: ModelSelection) => {
        const sessionId = await createSession();
        if (model) await selectSessionModel(sessionId, model);
        await sendPrompt(sessionId, text);
        push(
          <ChatView
            sessionId={sessionId}
            title={text.slice(0, 24)}
            model={model?.model}
            modelProvider={model?.provider}
            initialPending
          />,
        );
      }}
    />
  );
}

export default function NewChatCommand() {
  return <NewChatFlow />;
}
