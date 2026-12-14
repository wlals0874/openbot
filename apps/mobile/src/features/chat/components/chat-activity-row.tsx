import { avatarHeadColor } from "@openbot/brand/bloub-avatar";
import type { AvatarMood } from "@openbot/brand/bloub-avatar-motion";
import type { AgentStepActivity } from "@openbot/contracts/ipc";
import { useThemeColor } from "heroui-native/hooks";
import type { LucideIcon } from "lucide-react-native";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import FileText from "lucide-react-native/icons/file-text";
import Globe from "lucide-react-native/icons/globe";
import ListChecks from "lucide-react-native/icons/list-checks";
import Pencil from "lucide-react-native/icons/pencil";
import Search from "lucide-react-native/icons/search";
import SquareTerminal from "lucide-react-native/icons/square-terminal";
import Users from "lucide-react-native/icons/users";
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
  CHAT_MOTION,
  REDUCED_FADE_IN,
  REPLY_SURFACE_MORPH,
  ROW_IN,
  ROW_ORIGIN,
  STATUS_PILL,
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
import {
  DUET_PILL_LOOK,
  DUET_QUIET_LABEL,
  DUET_QUIET_LOOK,
  DuetReceiptContext,
  DuetWaitingPill,
} from "./duet-waiting-pill";
import { placeInList } from "./list-frame";
import { ThinkingTextGradient } from "./thinking-text-gradient";
import { usePacedStatus } from "./use-paced-status";

const LABEL_LINES = 2;
const PRESS_EASING = cubicBezier(0.23, 1, 0.32, 1);
// When the label changes, the old words fade out where they stand while the new ones fade in over
// them on the same curve. A leaving view is drawn outside the layout, so the two never stack; a
// change of height reaches the list as content growth and moves on its follow curve.
const LABEL_IN = FadeIn.duration(ACTIVITY_SWAP_MS).easing(CHAT_EASE_OUT).reduceMotion(ReduceMotion.Never);
const LABEL_OUT = FadeOut.duration(ACTIVITY_SWAP_MS).easing(CHAT_EASE_OUT).reduceMotion(ReduceMotion.Never);

// The status surface of a waiting row whose reply is taking over. The reply's bubble grows out of it
// (ChatBubble): the words and their colour are read on the JS side, the place on the UI runtime,
// across the page and down the list's content. Both are named by the chat, the speaker and the task
// the row stood for (reply-pill), so neither is ever read as another task's.
export type ReplyPill = PillOffer & { label: string; color: ColorValue; look?: PillLook };
// How a surface other than the status pill is drawn, so its reply grows out of what was on screen:
// its corner, where its words sit across its height, and whether it has an outline.
export type PillLook = { radius: number; labelX: number; labelRight: number; height: number; outlined: boolean };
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

// The status surface a reply takes over from: its own speaker's row, leaving now and not yet taken.
// Another agent's row is never a reply's to take, and of several replies only the first to ask has it.
export function replyPillFor(
  pills: ReplyPills | null,
  speakerId: string | undefined,
  claimant: string,
): ReplyPill | null {
  if (!REPLY_SURFACE_MORPH || !pills) return null;
  return claimPill(pills.entries, speakerId ?? pills.ownKey, claimant, Date.now());
}

// The duet's line icon for each kind of step; a plain working step keeps the dot.
const STEP_ICONS: Record<AgentStepActivity, LucideIcon | null> = {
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
  // The agent waits for the person: a question, an approval or a browser step.
  waiting?: boolean;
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
  // The chat's duet answers a turn without tools from the read mark: the dot stays there, and the
  // reply grows out of a "…" in the pill's place. A tool step lets the pill fly in and open as before.
  const receipt = useContext(DuetReceiptContext);
  const [toolTurn, setToolTurn] = useState<string | null>(null);
  if (spec.step && toolTurn !== (turnId ?? "")) setToolTurn(turnId ?? "");
  const usedTools = Boolean(spec.step) || toolTurn === (turnId ?? "");
  const [onMark, setOnMark] = useState(false);
  const markNow = onMark || (duet && receipt?.read !== undefined && Boolean(receipt.messageId));
  if (markNow && !onMark) setOnMark(true);
  // A wait for the person (a question, an approval) shows its pill.
  const quiet = duet && markNow && !usedTools && !spec.waiting;
  const [released, setReleased] = useState(false);
  if (!released && !quiet && !leaving) setReleased(true);
  const held = duet && !released && (quiet || leaving);
  // The duet's pill is itself what opens the task, so it shows no chevron; unseen, it opens nothing.
  const onPress = held ? undefined : spec.onPress;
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
  // The reply that takes over is still folded when the row starts to leave: the surface is placed
  // now, before that reply unfolds and pushes the row down.
  useLayoutEffect(() => {
    if (!entries || !leaving || !token) return;
    const pill = offerPill(entries, {
      key,
      token,
      label: held ? DUET_QUIET_LABEL : label,
      color: duet ? muted : foreground,
      look: held ? DUET_QUIET_LOOK : duet ? DUET_PILL_LOOK : undefined,
      taken: false,
      claimant: null,
      until: null,
    });
    place();
    return () => {
      retirePill(pill, Date.now(), PILL_KEEP_MS);
      setTimeout(() => expirePill(entries, key, token, Date.now()), PILL_KEEP_MS);
    };
  }, [entries, leaving, key, token, label, foreground, muted, duet, held, place]);
  return (
    <Animated.View
      // The duet's row grows out of the dot that flies in, so it doesn't fade in as a whole.
      entering={reducedMotion ? REDUCED_FADE_IN : duet ? undefined : ROW_IN}
      style={ROW_ORIGIN}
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
        <Animated.View
          className="flex-row items-center gap-2 px-1 py-2"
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
                hold={held}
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
