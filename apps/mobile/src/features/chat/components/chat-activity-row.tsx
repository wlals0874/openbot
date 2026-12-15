import { avatarHeadColor } from "@openbot/brand/bloub-avatar";
import type { AvatarMood } from "@openbot/brand/bloub-avatar-motion";
import type { AgentStepActivity } from "@openbot/contracts/ipc";
import { useThemeColor } from "heroui-native/hooks";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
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
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnUI } from "react-native-worklets";
import { BloubAvatarPreview } from "@/features/agents/components/bloub-avatar";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { haptics } from "@/shared/lib/haptics";
import { useReducedMotion } from "@/shared/lib/motion";
import { useText } from "@/shared/lib/text";
import { MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import {
  ChevronRight,
  FileText,
  Globe,
  ListChecks,
  type OpenBotIcon,
  Pencil,
  Search,
  SquareTerminal,
  Users,
} from "@/shared/ui/icons";
import {
  ACTIVITY_SWAP_MS,
  CHAT_EASE_OUT,
  CHAT_MOTION,
  REDUCED_FADE_IN,
  REPLY_SURFACE_MORPH,
  ROW_IN,
  ROW_ORIGIN,
  STATUS_PILL,
  WAITING_FADE_MS,
} from "../model/chat-motion-tokens";
import { pillMinWidth } from "../model/reply-morph";
import {
  claimPill,
  closePillSlot,
  expirePill,
  offerPill,
  openPillSlot,
  type PillOffer,
  type PillSlots,
  pillTask,
  pillToken,
  retirePill,
  storePillRect,
} from "../model/reply-pill";
import { ChatMotionTuningContext } from "./chat-motion-tuning";
import { ComposerEdgeContext } from "./composer-emerge";
import { DUET_PILL_LOOK, DuetWaitingPill } from "./duet-waiting-pill";
import { placeInList } from "./list-frame";
import { ThinkingTextGradient } from "./thinking-text-gradient";
import { usePacedStatus } from "./use-paced-status";

const LABEL_LINES = 2;
const PRESS_EASING = cubicBezier(0.23, 1, 0.32, 1);
// When the label changes, the old words fade out where they stand while the new ones fade in over
// them on the same curve. A leaving view is drawn outside the layout, so the two never stack; a
// change of height reaches the list as content growth and moves on its follow curve.
const LABEL_IN = FadeIn.duration(ACTIVITY_SWAP_MS).easing(CHAT_EASE_OUT).reduceMotion(ReduceMotion.Never);
// The duet's row that leaves for its reply stays whole until the reply's surface is placed on it, so
// the two never show a gap. Unless a surface takes it this long, it fades as other rows do.
const LEAVE_HOLD_MS = 400;
const LABEL_OUT = FadeOut.duration(ACTIVITY_SWAP_MS).easing(CHAT_EASE_OUT).reduceMotion(ReduceMotion.Never);

// The status surface of a waiting row whose reply is taking over. The reply's bubble grows out of it
// (ChatBubble): the words and their colour are read on the JS side, the place on the UI runtime,
// across the page and down the list's content. Both are named by the chat, the speaker and the task
// the row stood for (reply-pill), so neither is ever read as another task's.
// A row that stays (its task goes on) offers its surface as standing: a short update grows out of it
// and is `handed` it once read, and the row then stands for a fresh surface below that update.
export type ReplyPill = PillOffer & {
  label: string;
  color: ColorValue;
  look?: PillLook;
  // The colour of the look's dot.
  accent?: ColorValue;
  // The row's own pill, put out by the surface that takes it over in the frame the surface is placed.
  hide?: SharedValue<number>;
  standing: boolean;
  handed?: (token: string) => void;
};
// How a surface other than the status pill is drawn, so its reply grows out of what was on screen:
// its corner, where its words sit across its height, whether it has an outline or a fill, and the
// dot before its words.
export type PillLook = {
  radius: number;
  labelX: number;
  labelRight: number;
  height: number;
  outlined: boolean;
  filled: boolean;
  dot: { x: number; size: number } | null;
  // How wide the surface closes in to before its reply grows out of it. Null: it grows as it is.
  closesTo: number | null;
};
export type ReplyPills = {
  entries: Map<string, ReplyPill>;
  slots: SharedValue<PillSlots>;
  // The key of the row of a reply that names no speaker: the chat's own.
  ownKey: string;
  room: string;
  // The next number for a task. A row with no turn id has only this to tell its tasks apart.
  issue: () => number;
};
export const ReplyPillsContext = createContext<ReplyPills | null>(null);
// How long a surface outlives the row that offered it: its reply reads the place a few frames after
// it mounts, which can be after the row is let go.
const PILL_KEEP_MS = CHAT_MOTION.replyMorph;

export function useReplyPills(ownKey: string, room: string): ReplyPills {
  const slots = useSharedValue<PillSlots>({});
  const [issue] = useState(() => {
    let issued = 0;
    return () => {
      issued += 1;
      return issued;
    };
  });
  // The list outlives its chat. Another chat starts with no offers; the places left on the UI runtime
  // are named by the chat they were measured in, and go when their rows do.
  const offers = useMemo(() => ({ room, entries: new Map<string, ReplyPill>() }), [room]);
  return useMemo(() => ({ ...offers, slots, ownKey, issue }), [offers, slots, ownKey, issue]);
}

// The status surface a reply takes over from: its own speaker's row, not yet taken. Another agent's
// row is never a reply's to take, and of several replies only the first to ask has it. An update
// within the task (`standingOnly`) never takes the surface of a row that is leaving for its reply.
export function replyPillFor(
  pills: ReplyPills | null,
  speakerId: string | undefined,
  claimant: string,
  standingOnly = false,
): ReplyPill | null {
  if (!REPLY_SURFACE_MORPH || !pills) return null;
  const key = speakerId ?? pills.ownKey;
  if (standingOnly && !pills.entries.get(key)?.standing) return null;
  return claimPill(pills.entries, key, claimant, Date.now());
}

// The duet's line icon for each kind of step; a plain working step keeps the dot.
const STEP_ICONS: Record<AgentStepActivity, OpenBotIcon | null> = {
  searching: Search,
  browsing: Globe,
  reading: FileText,
  running: SquareTerminal,
  editing: Pencil,
  delegating: Users,
  reviewing: ListChecks,
  working: null,
};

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
  // The kind of step the agent is on, when it said: the duet shows its line icon for the dot.
  step?: AgentStepActivity;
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
  const { key, turnId, leaving = false } = spec;
  const label = usePacedStatus(spec.label, !reducedMotion);
  // The surface only widens while its task runs, so a shorter label doesn't pull its edge back and
  // forth. Another task, or another room for the row, starts over.
  const [widest, setWidest] = useState({ turnId, room: 0, width: 0 });
  const sameTask = !turnId || !widest.turnId || turnId === widest.turnId;
  if (turnId && turnId !== widest.turnId) setWidest({ turnId, room: widest.room, width: sameTask ? widest.width : 0 });
  const pills = useContext(ReplyPillsContext);
  const duet = useContext(ChatMotionTuningContext).duetWaiting;
  const accent = useThemeColor("accent");
  const agentColor = spec.agent
    ? avatarHeadColor(spec.agent.avatarSeed, spec.agent.avatarHue, spec.agent.avatarColor)
    : accent;
  // The duet's pill is itself what opens the task, so it shows no chevron.
  const onPress = spec.onPress;
  const list = useContext(ComposerEdgeContext)?.list;
  const pillRef = useAnimatedRef<ViewInstance>();
  const slots = REPLY_SURFACE_MORPH && !reducedMotion ? pills?.slots : undefined;
  const entries = slots ? pills?.entries : undefined;
  // The task this row stands for now. Its surface's place and its offer carry the task's name.
  const issue = pills?.issue;
  const [task, setTask] = useState(() => (issue ? pillTask(null, turnId, leaving, issue) : null));
  const current = issue ? pillTask(task, turnId, leaving, issue) : null;
  if (current !== task) setTask(current);
  const token = pills && current ? pillToken(pills.room, key, current.serial) : undefined;
  const holds = duet && !reducedMotion;
  const handedOff = useSharedValue(0);
  useEffect(() => {
    // A row that outlives its task and stands for the next one is shown again.
    if (!holds || !leaving) {
      handedOff.set(0);
      return;
    }
    const timer = setTimeout(
      () => handedOff.set(withTiming(1, { duration: WAITING_FADE_MS, reduceMotion: ReduceMotion.Never })),
      entries ? LEAVE_HOLD_MS : 0,
    );
    return () => clearTimeout(timer);
  }, [holds, leaving, entries, handedOff]);
  const handedStyle = useAnimatedStyle(() => ({ opacity: 1 - handedOff.get() }));
  const place = useCallback(() => {
    if (!slots || !list || !token) return;
    scheduleOnUI(() => {
      "worklet";
      const measured = measure(pillRef);
      const placed = measured && measured.width > 0 ? placeInList(list, measured) : null;
      if (!measured || !placed) return;
      const rect = { x: measured.pageX, y: placed.contentY, width: measured.width, height: measured.height };
      slots.modify((all) => {
        "worklet";
        return storePillRect(all, key, token, rect);
      });
    });
  }, [slots, list, pillRef, key, token]);
  // A task's slot opens empty before its surface is placed, so a surface that can't be measured
  // leaves its reply nothing to grow from, not the place of the task before.
  const closing = useRef<ReturnType<typeof setTimeout> | null>(null);
  useLayoutEffect(() => {
    if (!slots || !token) return;
    if (closing.current) clearTimeout(closing.current);
    scheduleOnUI(() => {
      "worklet";
      slots.modify((all) => {
        "worklet";
        return openPillSlot(all, key, token);
      });
    });
    // The place stays a moment on the UI runtime: the reply may read it a frame after this row is
    // let go. Then it goes, if the reply hasn't taken it by then.
    return () => {
      closing.current = setTimeout(() => {
        scheduleOnUI(() => {
          "worklet";
          slots.modify((all) => {
            "worklet";
            return closePillSlot(all, key, token);
          });
        });
      }, PILL_KEEP_MS);
    };
  }, [slots, key, token]);
  // An update that grew out of the surface has read its place: the row, still waiting, stands for a
  // new task number, so its next reply finds a fresh place below that update rather than one taken.
  const shownToken = useRef(token);
  useLayoutEffect(() => {
    shownToken.current = token;
  }, [token]);
  const handed = useCallback(
    (from: string) => {
      if (!issue || from !== shownToken.current) return;
      const serial = issue();
      setTask((kept) => (kept && !kept.leaving ? { ...kept, serial } : kept));
    },
    [issue],
  );
  // The reply that takes over is still folded when the row starts to leave: the surface is placed
  // now, before that reply unfolds and pushes the row down. While the task goes on the surface is
  // offered as standing, for an update that comes in on its way.
  useLayoutEffect(() => {
    if (!entries || !token) return;
    const pill = offerPill(entries, {
      key,
      token,
      label,
      color: duet ? muted : foreground,
      look: duet ? DUET_PILL_LOOK : undefined,
      // An icon stands where the dot was for a step that has one.
      accent: duet && !(spec.step && STEP_ICONS[spec.step]) ? agentColor : undefined,
      hide: holds ? handedOff : undefined,
      standing: !leaving,
      handed,
      taken: false,
      claimant: null,
      until: null,
    });
    place();
    return () => {
      retirePill(pill, Date.now(), PILL_KEEP_MS);
      setTimeout(() => expirePill(entries, key, token, Date.now()), PILL_KEEP_MS);
    };
  }, [
    entries,
    leaving,
    key,
    token,
    label,
    foreground,
    muted,
    duet,
    place,
    handed,
    agentColor,
    spec.step,
    holds,
    handedOff,
  ]);
  return (
    <Animated.View
      // The duet's row grows out of the dot that flies in, so it doesn't fade in as a whole.
      entering={reducedMotion ? REDUCED_FADE_IN : duet ? undefined : ROW_IN}
      style={[ROW_ORIGIN, holds ? handedStyle : undefined]}
    >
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
        {/* The duet's row has no avatar or chevron to make room for, so it is only as tall as its pill. */}
        <Animated.View
          className={duet ? "flex-row items-center gap-2 px-1" : "flex-row items-center gap-2 px-1 py-2"}
          style={{
            transform: [{ scale: pressed && onPress && !reducedMotion ? 0.98 : 1 }],
            transitionProperty: "transform",
            transitionDuration: 120,
            transitionTimingFunction: PRESS_EASING,
          }}
        >
          {spec.agent && !duet ? (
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
            {duet ? (
              <DuetWaitingPill
                label={label}
                room={widest.room}
                foreground={foreground}
                muted={muted}
                accent={agentColor}
                icon={spec.step ? STEP_ICONS[spec.step] : null}
                fill={fill}
                pillRef={pillRef}
              />
            ) : (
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
                <LabelSwap label={label} animated={!reducedMotion}>
                  <ThinkingTextGradient
                    text={label}
                    numberOfLines={LABEL_LINES}
                    foreground={foreground}
                    muted={muted}
                    enabled={spec.shimmer}
                  />
                </LabelSwap>
              </Animated.View>
            )}
          </View>
          {onPress && !duet ? <ChevronRight size={16} color={muted} style={MIRROR_IN_RTL} /> : null}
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
