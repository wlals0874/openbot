import type { AvatarMood } from "@openbot/brand/bloub-avatar-motion";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type ColorValue, Pressable, View, type ViewInstance } from "react-native";
import Animated, {
  cubicBezier,
  FadeIn,
  FadeOut,
  measure,
  ReduceMotion,
  type SharedValue,
  useAnimatedRef,
  useSharedValue,
} from "react-native-reanimated";
import { scheduleOnUI } from "react-native-worklets";
import { BloubAvatarPreview } from "@/features/agents/components/bloub-avatar";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { haptics } from "@/shared/lib/haptics";
import { useReducedMotion } from "@/shared/lib/motion";
import { useText } from "@/shared/lib/text";
import { MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import {
  ACTIVITY_SWAP_MS,
  CHAT_EASE_OUT,
  REDUCED_FADE_IN,
  REPLY_SURFACE_MORPH,
  SEND_SHARPEN_MS,
  STATUS_PILL,
} from "../model/chat-motion-tokens";
import { type MorphRect, pillMinWidth } from "../model/reply-morph";
import { ComposerEdgeContext } from "./composer-emerge";
import { placeInList } from "./list-frame";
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

// The status surface of a waiting row whose reply is taking over. The reply's bubble grows out of it
// (ChatBubble): the words and their colour are read on the JS side, the place on the UI runtime,
// across the page and down the list's content.
export type ReplyPill = { key: string; label: string; color: ColorValue; taken: boolean };
export type ReplyPills = {
  entries: Map<string, ReplyPill>;
  rects: SharedValue<Record<string, MorphRect>>;
  // The key of the row of a reply that names no speaker: the chat's own.
  ownKey: string;
};
export const ReplyPillsContext = createContext<ReplyPills | null>(null);

export function useReplyPills(ownKey: string): ReplyPills {
  const rects = useSharedValue<Record<string, MorphRect>>({});
  const [entries] = useState(() => new Map<string, ReplyPill>());
  return useMemo(() => ({ entries, rects, ownKey }), [entries, rects, ownKey]);
}

// The status surface a reply takes over from: its own speaker's row, leaving now and not yet taken.
// Another agent's row is never a reply's to take.
export function replyPillFor(pills: ReplyPills | null, speakerId: string | undefined): ReplyPill | null {
  if (!REPLY_SURFACE_MORPH || !pills) return null;
  const pill = pills.entries.get(speakerId ?? pills.ownKey);
  return pill && !pill.taken ? pill : null;
}

const PILL = {
  paddingHorizontal: STATUS_PILL.paddingX,
  paddingVertical: STATUS_PILL.paddingY,
  borderRadius: STATUS_PILL.radius,
  borderCurve: "circular",
} as const;

export interface ChatActivitySpec {
  key: string;
  // The task the row stands for. The status surface keeps its width only within one.
  turnId?: string;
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
  fill,
}: {
  spec: ChatActivitySpec;
  foreground: ColorValue;
  muted: ColorValue;
  // The reply bubble's own fill, when the chat sets one.
  fill?: string;
}) {
  const { t } = useText();
  const reducedMotion = useReducedMotion();
  const [pressed, setPressed] = useState(false);
  const { onPress, key, turnId, label, leaving = false } = spec;
  // The surface only widens while its task runs, so a shorter label doesn't pull its edge back and
  // forth. Another task, or another room for the row, starts over.
  const [widest, setWidest] = useState({ turnId, room: 0, width: 0 });
  const sameTask = !turnId || !widest.turnId || turnId === widest.turnId;
  if (turnId && turnId !== widest.turnId) setWidest({ turnId, room: widest.room, width: sameTask ? widest.width : 0 });
  const pills = useContext(ReplyPillsContext);
  const list = useContext(ComposerEdgeContext)?.list;
  const pillRef = useAnimatedRef<ViewInstance>();
  const rects = REPLY_SURFACE_MORPH && !reducedMotion ? pills?.rects : undefined;
  const entries = rects ? pills?.entries : undefined;
  const place = useCallback(() => {
    if (!rects || !list) return;
    scheduleOnUI(() => {
      "worklet";
      const measured = measure(pillRef);
      const placed = measured && measured.width > 0 ? placeInList(list, measured) : null;
      if (!measured || !placed) return;
      const rect = { x: measured.pageX, y: placed.contentY, width: measured.width, height: measured.height };
      rects.modify((all) => {
        "worklet";
        all[key] = rect;
        return all;
      });
    });
  }, [rects, list, pillRef, key]);
  // The reply that takes over is still folded when the row starts to leave: the surface is placed
  // now, before that reply unfolds and pushes the row down.
  useLayoutEffect(() => {
    if (!entries || !leaving) return;
    entries.set(key, { key, label, color: foreground, taken: false });
    place();
    // The place stays on the UI runtime: the reply may read it a frame after this row is let go, and
    // the next wait of this agent places its surface again.
    return () => {
      entries.delete(key);
    };
  }, [entries, leaving, key, label, foreground, place]);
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
          <View
            className="min-w-0 flex-1 items-start"
            onLayout={(event) => {
              const room = event.nativeEvent.layout.width;
              setWidest((kept) =>
                Math.abs(room - kept.room) <= 0.5 ? kept : { ...kept, room, width: kept.room > 0 ? 0 : kept.width },
              );
            }}
          >
            <Animated.View
              ref={pillRef}
              collapsable={false}
              className={`max-w-full border border-border ${fill ? "" : "bg-control/60"}`}
              style={[PILL, { minWidth: sameTask ? widest.width : 0 }, fill ? { backgroundColor: fill } : null]}
              onLayout={(event) => {
                const measured = event.nativeEvent.layout.width;
                setWidest((kept) => {
                  const width = pillMinWidth(kept.width, measured);
                  return width === kept.width ? kept : { ...kept, width };
                });
                place();
              }}
            >
              <LabelSwap label={spec.label} animated={!reducedMotion}>
                <ThinkingTextGradient
                  text={spec.label}
                  numberOfLines={LABEL_LINES}
                  foreground={foreground}
                  muted={muted}
                  enabled={spec.shimmer}
                />
              </LabelSwap>
            </Animated.View>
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
