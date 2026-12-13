import type { AvatarMood } from "@openbot/brand/bloub-avatar-motion";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import { type ReactNode, useRef, useState } from "react";
import { type ColorValue, Pressable, View } from "react-native";
import Animated, { cubicBezier, FadeIn, FadeOut, ReduceMotion } from "react-native-reanimated";
import { BloubAvatarPreview } from "@/features/agents/components/bloub-avatar";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { haptics } from "@/shared/lib/haptics";
import { useReducedMotion } from "@/shared/lib/motion";
import { useText } from "@/shared/lib/text";
import { MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { ACTIVITY_SWAP_MS, CHAT_EASE_OUT, REDUCED_FADE_IN, SEND_SHARPEN_MS } from "../model/chat-motion-tokens";
import { ThinkingTextGradient } from "./thinking-text-gradient";

const LABEL_LINES = 2;
const PRESS_EASING = cubicBezier(0.23, 1, 0.32, 1);
// The row rises into view with the list from under the composer, so it only fades in.
const ACTIVITY_IN = FadeIn.duration(SEND_SHARPEN_MS).reduceMotion(ReduceMotion.Never);
// When the label changes, the old words fade out where they stand while the new ones fade in over
// them on the same curve. A leaving view is drawn outside the layout, so the two never stack; a
// change of height reaches the list as content growth and moves on its follow curve.
const LABEL_IN = FadeIn.duration(ACTIVITY_SWAP_MS).easing(CHAT_EASE_OUT).reduceMotion(ReduceMotion.Never);
const LABEL_OUT = FadeOut.duration(ACTIVITY_SWAP_MS).easing(CHAT_EASE_OUT).reduceMotion(ReduceMotion.Never);

export interface ChatActivitySpec {
  key: string;
  label: string;
  accessibilityLabel: string;
  agent?: Pick<MobileAgent, "id" | "serverId" | "avatarHue" | "avatarSeed" | "avatarColor">;
  mood: AvatarMood;
  online: boolean;
  animateAvatar: boolean;
  shimmer: boolean;
  // Its reply is taking over: the row fades out where it stands.
  leaving?: boolean;
  // Its reply has unfolded above it: the row keeps its room unseen until the list lets it go.
  gone?: boolean;
  onPress?: () => void;
}

export function ChatActivityRow({
  spec,
  foreground,
  muted,
}: {
  spec: ChatActivitySpec;
  foreground: ColorValue;
  muted: ColorValue;
}) {
  const { t } = useText();
  const reducedMotion = useReducedMotion();
  const [pressed, setPressed] = useState(false);
  const { onPress } = spec;
  return (
    <Animated.View entering={reducedMotion ? REDUCED_FADE_IN : ACTIVITY_IN}>
      <Pressable
        accessible
        accessibilityLiveRegion="polite"
        accessibilityRole={onPress ? "button" : "text"}
        accessibilityLabel={spec.accessibilityLabel}
        accessibilityHint={onPress ? t("mobile.chat.thinking.openHint") : undefined}
        onPressIn={() => setPressed(true)}
        onPressOut={() => setPressed(false)}
        onPress={() => {
          if (!onPress) return;
          void haptics.selection();
          onPress();
        }}
      >
        <Animated.View
          className="flex-row items-center gap-2 px-1 py-2"
          style={{
            transform: [{ scale: pressed && onPress && !reducedMotion ? 0.98 : 1 }],
            transitionProperty: "transform",
            transitionDuration: 120,
            transitionTimingFunction: PRESS_EASING,
          }}
        >
          {spec.agent ? (
            <BloubAvatarPreview
              agentId={spec.agent.id}
              serverId={spec.agent.serverId}
              hue={spec.agent.avatarHue}
              color={spec.agent.avatarColor}
              seed={spec.agent.avatarSeed}
              size={36}
              disconnected={!spec.online}
              mood={spec.mood}
              animateIdle={spec.animateAvatar}
            />
          ) : null}
          <View className="min-w-0 flex-1">
            <LabelSwap label={spec.label} animated={!reducedMotion}>
              <ThinkingTextGradient
                text={spec.label}
                numberOfLines={LABEL_LINES}
                foreground={foreground}
                muted={muted}
                enabled={spec.shimmer}
              />
            </LabelSwap>
          </View>
          {onPress ? <ChevronRight size={16} color={muted} style={MIRROR_IN_RTL} /> : null}
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

function LabelSwap({ label, animated, children }: { label: string; animated: boolean; children: ReactNode }) {
  // The first label comes in with the row; only a later one crossfades.
  const first = useRef(label);
  const changed = label !== first.current;
  if (changed) first.current = "";
  return (
    <Animated.View
      key={label}
      entering={animated && changed ? LABEL_IN : undefined}
      exiting={animated ? LABEL_OUT : undefined}
    >
      {children}
    </Animated.View>
  );
}
