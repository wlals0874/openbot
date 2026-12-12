import { Typography } from "heroui-native";
import { useEffect, useState } from "react";
import { View, type ViewStyle } from "react-native";
import { SYNC_STATUS_SKIP_MS } from "@/features/chat/model/chat-motion-tokens";
import { ConnectionStatusReveal } from "@/features/workspace/components/connection-status-reveal";
import { useText } from "@/shared/lib/text";

const SYNC_STATUS_HIDE_GRACE_MS = 300;
// How far the status reaches above the composer, so the latest button can step over it.
export const CHAT_SYNC_STATUS_LIFT = 28;

export function useChatSyncShown(syncing: boolean): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(syncing), syncing ? SYNC_STATUS_SKIP_MS : SYNC_STATUS_HIDE_GRACE_MS);
    return () => clearTimeout(timer);
  }, [syncing]);
  return shown;
}

function ChatSyncStatusText({ background }: { background: ViewStyle["backgroundColor"] }) {
  const { t } = useText();
  const label = t("mobile.chat.history.syncing");
  return (
    <View
      accessible
      accessibilityLabel={label}
      className="items-center rounded-full px-3 py-1"
      style={{ backgroundColor: background, borderCurve: "continuous" }}
    >
      <Typography.Paragraph
        type="body-xs"
        className="shrink text-text-secondary"
        numberOfLines={1}
        maxFontSizeMultiplier={1.2}
      >
        {label}
      </Typography.Paragraph>
    </View>
  );
}

// Floats above the composer over the chat rather than pushing the composer up, so a quick sync
// doesn't move anything.
export function ChatSyncStatus({ shown, background }: { shown: boolean; background: ViewStyle["backgroundColor"] }) {
  return (
    <View
      pointerEvents="none"
      style={{ position: "absolute", left: 0, right: 0, bottom: "100%", alignItems: "center", paddingBottom: 4 }}
    >
      <ConnectionStatusReveal value={shown ? true : null} collapseOnHide>
        {() => <ChatSyncStatusText background={background} />}
      </ConnectionStatusReveal>
    </View>
  );
}
