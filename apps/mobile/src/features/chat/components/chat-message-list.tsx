import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import type { LegendListProps } from "@legendapp/list/react-native";

import { avatarHeadColor } from "@openbot/brand/bloub-avatar";
import type { AgentProviderId } from "@openbot/contracts/agent-providers";
import { expandAttachmentReferences } from "@openbot/contracts/attachment-references";
import { expandChatTagReferences } from "@openbot/contracts/chat-tag-references";
import {
  type AgentModelChoice,
  type AttachmentSummary,
  agentProviderName,
  type BrowserTakeoverRequest,
  type TurnRetryOffer,
} from "@openbot/contracts/ipc";
import { markdownInlinePlainText, markdownPlainText } from "@openbot/contracts/markdown-preview-text";
import { router, useIsFocused } from "expo-router";
import { Button, Spinner, Typography } from "heroui-native";
import {
  type ComponentProps,
  createContext,
  memo,
  type PropsWithChildren,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AccessibilityInfo,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewInstance,
  type ViewStyle,
} from "react-native";
import { GestureDetector, type PanGesture } from "react-native-gesture-handler";
import Animated, {
  Easing,
  Extrapolation,
  FadeIn,
  interpolate,
  Keyframe,
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCSSVariable, useUniwind } from "uniwind";
import { BloubAvatarThumbnail } from "@/features/agents/components/bloub-avatar";
import { ChatActivityGroup } from "@/features/chat/components/chat-activity-group";
import {
  ChatActivityRow,
  type ChatActivitySpec,
  type ReplyPill,
  ReplyPillsContext,
  replyPillFor,
  useReplyPills,
} from "@/features/chat/components/chat-activity-row";
import { ChatAppSuggestion, ChatMcpSignIn } from "@/features/chat/components/chat-app-suggestion";
import { type ApprovalDecision, ChatApprovalCard } from "@/features/chat/components/chat-approval-card";
import {
  type ChatEventActions,
  ChatEventActionsContext,
  CompactionRow,
  NoticeRow,
  SiteEventRow,
  SkillEventRow,
} from "@/features/chat/components/chat-event-rows";
import { ChatExchangeGroup, ChatExchangeMarker } from "@/features/chat/components/chat-exchange-marker";
import {
  ChatMarkdown,
  ChatTextFitContext,
  chatMarkdownFits,
  chatMarkdownHasTable,
  openMessageLink,
} from "@/features/chat/components/chat-markdown";
import { ChatMemoryChanges } from "@/features/chat/components/chat-memory-changes";
import { ChatPlan } from "@/features/chat/components/chat-plan";
import { ChatQuestionPrompt } from "@/features/chat/components/chat-question-prompt";
import {
  RoutineGroupsContext,
  type RoutineGroupsState,
  RoutineMarkerRow,
  RoutineOpenContext,
  RoutineRunGroupRow,
  routineGroupKind,
} from "@/features/chat/components/chat-routine-marker";
import { ChatSubagents } from "@/features/chat/components/chat-subagents";
import { ChatTurnStepsRow } from "@/features/chat/components/chat-turn-steps-row";
import { DuetReadReceipt, DuetReceiptContext } from "@/features/chat/components/duet-waiting-pill";

import { CHAT_FOCUS_GAP, CHAT_ROW_GAP, type ChatMotion } from "@/features/chat/components/use-chat-motion";
import { useFoldScrollAnchor } from "@/features/chat/components/use-fold-scroll-anchor";
import {
  ArrivalEntrancesContext,
  ResumeArrivalContext,
  useArrivalEntrance,
  useMessageArrivals,
  useMessagesHeldWhileAway,
  useResumeWindow,
} from "@/features/chat/components/use-message-arrivals";
import type { QuestionPromptController } from "@/features/chat/components/use-question-prompt";
import { approvalTitle } from "@/features/chat/model/approval-text";
import { arrivalReadFrom, PROTECT_SINGLE_LONG_REPLY, READING_STOPS } from "@/features/chat/model/chat-arrival-policy";
import { chatHeaderHeight } from "@/features/chat/model/chat-layout";
import { chatListView } from "@/features/chat/model/chat-list-view";
import {
  type ChatBubbleMessage,
  type ChatMarkerGroup,
  type ChatMessage,
  chatRowHolding,
  chatRowIndex,
  firstChatRowOf,
  indexChatMessages,
} from "@/features/chat/model/chat-messages";
import {
  CHAT_EASE_OUT,
  CHAT_MOTION,
  CHAT_SCALE,
  REDUCED_FADE_IN,
  REDUCED_FADE_MS,
  REPLY_SURFACE_MORPH,
  REPLY_TEXT_REVEAL,
  WAITING_HANDOFF_MS,
  WAITING_OUT,
  WAITING_OUT_MS,
} from "@/features/chat/model/chat-motion-tokens";
import { rememberChatPlace } from "@/features/chat/model/chat-scroll-memory";
import { rowSizeMemory, saveRowSizesSoon } from "@/features/chat/model/row-size-file";
import {
  addRemeasure,
  keptRowSize,
  NO_REMEASURE,
  rememberRowSize,
  rowSizeScope,
} from "@/features/chat/model/row-size-memory";
import type { TurnStepsSummary } from "@/features/chat/model/turn-thinking";
import { readableOn } from "@/features/onboarding/model/onboarding-colors";
import { useRemoteChatContent } from "@/features/servers/model/use-remote-chat-content";
import { useChatBackdrop } from "@/features/settings/model/chat-backdrop";
import { useChatRowShown, useThinkingDisplayPreference } from "@/features/settings/model/chat-details";
import {
  MEMBER_BUBBLE_SHARE,
  mixColor,
  PLAIN_BUBBLE_SHARE,
  tintedMessageColor,
  useCustomMessageColor,
  useMessageColor,
} from "@/features/settings/model/message-color";
import { useRoutineCollapsePreference } from "@/features/settings/model/routine-collapse";
import { stopReadAloud } from "@/features/voice/model/message-reading";
import { useConnectionAppearance } from "@/features/workspace/components/use-connection-appearance";
import { type MobileAgent, useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { agentActivityMood, type MobileAgentActivity } from "@/features/workspace/model/agent-activity";
import type { PendingApproval } from "@/features/workspace/model/pending-approvals";
import { useColumnWidth } from "@/shared/components/adaptive-split";
import { MenuView } from "@/shared/components/menu-view";
import { LoadFailedView, RetryLine } from "@/shared/components/states/state-views";
import { diag } from "@/shared/lib/diag-log";
import { haptics } from "@/shared/lib/haptics";
import { useMotionPreference, useReducedMotion } from "@/shared/lib/motion";
import { useText } from "@/shared/lib/text";
import { END_X, lineDirectionStyle, MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { CirclePause, CircleX, CornerUpRight, GitFork, MessageCircleX } from "@/shared/ui/icons";
import { type BubbleTone, bubbleTone } from "../model/bubble-tone";
import { preloadChatMarkdown } from "../model/chat-markdown-parser";
import { mentionDraft } from "../model/chat-mentions";
import { olderLoadStep, olderLoadWaits, prependAnswer, prependRefix, rowsPutAbove } from "../model/chat-prepend";
import type { ChatTarget } from "../model/chat-target";
import {
  type MessageFileTarget,
  messageChipFileNames,
  messageFileDirectory,
  messageFileTarget,
  messageLinkFileTargets,
  messageTargetFileName,
} from "../model/message-file-target";
import { messageTime } from "../model/message-time";
import { isOutboxRowId } from "../model/outbox";
import { isStreamingReply } from "../model/reply-reveal";
import { sendRowHidden } from "../model/send-ghost-policy";
import { uploadProgressAt } from "../model/upload-progress";
import { ChatAgentNotice } from "./chat-agent-notice";
import { type AttachmentTint, ChatAttachmentView } from "./chat-attachment";
import { useChatBackdropBase } from "./chat-backdrop-layer";
import { ChatSolidSurfaceProvider } from "./chat-bubble-fill";
import { ChatFileActionsContext, type OpenMessageFile, useMessageFileOpener } from "./chat-file-actions";
import { ChatImageGallery } from "./chat-image-gallery";
import { ChatImageGeneration, imageGenerationStatus } from "./chat-image-generation";
import { ChatImageViewerProvider, isStackImage, isViewableImage } from "./chat-image-viewer";
import { ChatMessageActionsButton, ChatMessageReactions, useMessageActions } from "./chat-message-actions";
import { ChatMessageGesture } from "./chat-message-gesture";
import { ChatMotionTuningContext } from "./chat-motion-tuning";
import { ChatOutboxStatus, OutboxMessageMenu, type OutboxRowStatus } from "./chat-outbox-status";
import { ChatSelectableText } from "./chat-selectable-text";
import {
  type ChatSwipeGesture,
  ChatSwipeGestureContext,
  type ChatTimeReveal,
  ChatTimeRevealContext,
  ChatTimesMountedContext,
  MESSAGE_TIME_WIDTH,
} from "./chat-swipe-gesture";
import { ChatTagActionsContext, useTaggedTabOpener } from "./chat-tag-actions";
import { ChatVideoGeneration } from "./chat-video-generation";
import {
  type ComposerEdge,
  ComposerEdgeContext,
  ComposerEmerge,
  ComposerHold,
  emergeFillOpacity,
  useEmergeFill,
} from "./composer-emerge";
import { ReplyMorphWords, useReplyMorph } from "./reply-morph-surface";
import { SendGhostContext, type SendGhostRegistration } from "./send-ghost";
import { PhotoLandedContext } from "./upload-progress";
import { HistoryShownContext } from "./use-history-shown";
import { KeptOpenContext } from "./use-kept-open";
import { PreviewListContext } from "./use-list-settled";
import { useReplyHaptics } from "./use-reply-haptics";

const TAP_SLOP = 10;
const TAP_DURATION_MS = 400;
const HANDLE_MARGIN = 24;

type ThinkingRow = Extract<ChatMessage, { kind: "thinking" }>;
type MessageRowMessage = Exclude<ChatMessage, ThinkingRow> | ChatMarkerGroup;
type VisibleMessage = MessageRowMessage | ThinkingRow;

// How many photos and videos a row shows, for the diagnostics of a row that changes size.
function mediaCount(row: VisibleMessage) {
  if (row.kind !== "message" || !("attachments" in row)) return 0;
  return (row.attachments ?? []).filter((file) => file.kind === "image" || file.mimeType.startsWith("video/")).length;
}
const ROW_STYLE = { paddingBottom: CHAT_ROW_GAP };
const LIST_PADDING = 16;

const USER_BUBBLE_WIDTH = 0.92;
// How long a memory line that comes with the end of a reply waits before it rises.
const MEMORY_LINE_DELAY_MS = 240;
const AGENT_CHART_WIDTH = 0.92;
const ACTIVITY_LINE_CHARACTERS = 400;

function activityLine(text: string): string {
  const characters = Array.from(
    text
      .slice(0, ACTIVITY_LINE_CHARACTERS * 4)
      .replace(/\s+/gu, " ")
      .trim(),
  );
  const cut = characters.length > ACTIVITY_LINE_CHARACTERS || text.length > ACTIVITY_LINE_CHARACTERS * 4;
  if (!cut) return characters.join("");
  const kept = characters.slice(0, ACTIVITY_LINE_CHARACTERS);
  if (/^[\uD800-\uDBFF]$/u.test(kept.at(-1) ?? "")) kept.pop();
  return `${kept.join("").trimEnd()}…`;
}

function rowKey(message: VisibleMessage): string {
  return message.id;
}
function rowType(message: VisibleMessage, routineGroups: RoutineGroupsState): string {
  if (message.kind === "message") return message.author;
  if (message.kind === "routine-run-group") return routineGroupKind(routineGroups, message);
  return message.kind;
}
// A row that takes back its last size this soon is flipping between two layouts.
const ROW_FLIP_MS = 1000;
// Diagnostics: a later change of a row's size this far is logged, a growth at most this often a row.
const ROW_RESIZE_REPORT = 4;
const ROW_RESIZE_GAP_MS = 1000;
const ESTIMATED_ROW_SIZE = 73;
// How long the prepend diagnostic waits for the size change that carries the added rows.
const PREPEND_SETTLE_MS = 1000;
// Row heights as last measured, for every list, kept across launches (row-size-file).
const rowSizes = rowSizeMemory();
// The remeasure summary is logged once rows have stopped changing for this long.
const REMEASURE_REPORT_MS = 600;
// A waiting row outlasts its send until the turn the send starts shows, or the send fails; this caps
// the wait for a turn that never comes.
const SENT_GAP_MAX_MS = 3000;
const NO_RESTORE_ASK = { asked: 0, restore: true, start: null, end: null, scroll: null };
const DRAW_SCREENS = 1;
const PRELOAD_ROWS = 16;
const PRELOAD_CHARACTERS = 6000;

function useNearbyMarkdown(
  rows: VisibleMessage[],
  listRows: VisibleMessage[],
  enabled: boolean,
  listRef: ChatMotion["listRef"],
) {
  const latestRows = useLatest(rows);
  useEffect(() => {
    if (!enabled) return;
    const list = listRef.current;
    if (!list) return;
    let idle: number | undefined;
    const prepare = () => {
      if (idle !== undefined) cancelIdleCallback(idle);
      const { start, end } = list.getState();
      let step = 0;
      const next = () => {
        while (step < PRELOAD_ROWS * 2) {
          const distance = Math.floor(step / 2) + 1;
          const index = step % 2 === 0 ? start - distance : end + distance;
          const row = latestRows.current[index];
          step += 1;
          if (
            row?.kind !== "message" ||
            row.id !== listRows[index]?.id ||
            row.status !== "completed" ||
            row.body.length > PRELOAD_CHARACTERS
          )
            continue;
          if (!preloadChatMarkdown(row.body)) continue;
          idle = requestIdleCallback(next);
          return;
        }
        idle = undefined;
      };
      idle = requestIdleCallback(next);
    };
    if (Math.abs(list.getState().scrollVelocity) < ADAPTIVE_RENDER.enterVelocity) prepare();
    const stop = list.getState().listen("adaptiveRender", (mode) => {
      if (mode === "light") {
        if (idle !== undefined) cancelIdleCallback(idle);
        idle = undefined;
      } else prepare();
    });
    return () => {
      stop();
      if (idle !== undefined) cancelIdleCallback(idle);
    };
  }, [latestRows, listRows, enabled, listRef]);
}

const OPENING_DRAW_SCREENS = 0.1;
const ADAPTIVE_RENDER = { enterVelocity: 1.5, exitVelocity: 0.5 };
const FOLLOW_END = { animated: false, on: { dataChange: true, itemLayout: true, footerLayout: true, layout: true } };
// After the opening the library follows only the list's frame; rows that arrive or grow stay ours.
const FOLLOW_FRAME = { animated: false, on: { layout: true, footerLayout: true } };

// A sent bubble settles in place while the list makes room for it, instead of flying up from the
// composer.
// A sent message arrives as the composer's ghost (send-ghost.tsx) and takes its row on landing. A
// user row without a ghost, such as one with photos or files, a reply or a selection, comes up from
// the composer's edge the same way (ComposerEmerge). With reduced motion it only fades in.
const userEntrance = (delay: number) => FadeIn.delay(delay).duration(REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);
// The reply bubble grows out of the waiting row: its surface fades in from slightly small at the
// corner nearest the avatar.
const REPLY_APPEAR = { duration: CHAT_MOTION.replyAppear, easing: CHAT_EASE_OUT, reduceMotion: ReduceMotion.System };
const REPLY_ORIGIN = { transformOrigin: "0% 0%" } as const;
const BUBBLE_CORNER = { borderCurve: "circular", borderRadius: 22 } as const;
const MORPH_CLIPS = { overflow: "hidden" } as const;
// A reply waiting for its first word, or handing over from its waiting row, takes no room: words
// that already arrived stay out of sight until it rises.
const FOLDED = { height: 0, overflow: "hidden" } as const;
const MORPH_ROOM = { overflow: "visible" } as const;
// A reply bubble's padding, as its row sets it (bubbleFor).
const BUBBLE_PADDING = "px-4 py-3";
// Its sides, px-4, and the room its words keep past their longest line when it sizes itself to them.
const BUBBLE_SIDES = 32;
const FIT_SLACK = 2;

const PHOTO_TARGET = { maxWidth: "100%" } as const;
// Hidden until the photo flying from the composer lands on it, then shown in that same frame.
function PhotoFlightTarget({ children, flightId }: PropsWithChildren<{ flightId: string | undefined }>) {
  const ghost = useContext(SendGhostContext);
  const targetRef = flightId ? ghost?.targetFor(flightId) : undefined;
  const revealed = ghost?.revealed;
  const hidesForGhost = useAnimatedStyle(() => ({
    opacity: sendRowHidden(revealed?.get(), flightId) ? 0 : 1,
  }));
  const landed = useDerivedValue(() => !sendRowHidden(revealed?.get(), flightId));
  return (
    <Animated.View ref={targetRef} collapsable={false} style={[PHOTO_TARGET, hidesForGhost]}>
      <PhotoLandedContext value={landed}>{children}</PhotoLandedContext>
    </Animated.View>
  );
}

function ChatBubble({
  children,
  agent,
  collapsed = false,
  className,
  style,
  fill,
  flightId,
  pill = null,
  streaming = false,
  fits,
}: PropsWithChildren<{
  agent: boolean;
  // The list's width, when the body is plain paragraphs the bubble can size to (chatMarkdownFits).
  fits?: number;
  flightId?: string;
  streaming?: boolean;
  // The waiting row's status surface this reply takes over from: its backdrop grows out of it.
  pill?: ReplyPill | null;
  fill: string | undefined;
  collapsed?: boolean;
  className: string;
  style: ComponentProps<typeof Animated.View>["style"];
}>) {
  const reducedMotion = useReducedMotion();
  // iOS gives wrapped text the whole width it may take, so a bubble whose lines break short of it
  // stays wider than its words. Once its words wrap, they keep that width to lay out in, so their lines
  // don't change, and the bubble narrows to the longest of them.
  const reaches = useRef(new Map<string, number>());
  const [reach, setReach] = useState(0);
  const [room, setRoom] = useState<{ fits: number; width: number } | null>(null);
  const report = useCallback((paragraph: string, next: number | null) => {
    if (next === null) reaches.current.delete(paragraph);
    else reaches.current.set(paragraph, next);
    let widest = 0;
    for (const value of reaches.current.values()) widest = Math.max(widest, value);
    setReach(widest);
  }, []);
  const roomWidth = fits !== undefined && room?.fits === fits ? room.width : null;
  const fitWidth =
    roomWidth !== null && reach > 0 && reach + FIT_SLACK < roomWidth ? Math.ceil(reach) + FIT_SLACK : null;
  const measureRoom = useCallback(
    (event: LayoutChangeEvent) => {
      if (fits === undefined) return;
      const width = event.nativeEvent.layout.width;
      setRoom((last) => (last?.fits === fits && last.width === width ? last : { fits, width }));
    },
    [fits],
  );
  const words =
    fits === undefined ? (
      children
    ) : (
      <ChatTextFitContext value={report}>
        <View onLayout={measureRoom} style={fitWidth !== null ? { width: roomWidth ?? undefined } : undefined}>
          {children}
        </View>
      </ChatTextFitContext>
    );
  const shown = useSharedValue(collapsed ? 0 : 1);
  useLayoutEffect(() => {
    shown.set(collapsed ? 0 : withTiming(1, REPLY_APPEAR));
  }, [collapsed, shown]);
  // A reply rising from the composer fills in on its clock, as a sent bubble does; it doesn't grow.
  const emergeFill = useEmergeFill();
  const appear = useDerivedValue(() => {
    if (emergeFill) return { opacity: emergeFillOpacity(emergeFill.get()), scale: 1 };
    return {
      opacity: shown.get(),
      scale: reducedMotion ? 1 : CHAT_SCALE.bubbleFrom + (1 - CHAT_SCALE.bubbleFrom) * shown.get(),
    };
  });
  const background = useAnimatedStyle(() => {
    const now = appear.get();
    return { opacity: now.opacity, transform: [{ scale: now.scale }] };
  });
  // A reply that grows out of its waiting row's surface takes that one entrance instead of the two above.
  const morph = useReplyMorph(
    agent && !flightId ? pill : null,
    BUBBLE_CORNER.borderRadius,
    agent && !flightId && streaming && !reducedMotion,
    streaming,
    appear,
  );
  // Its words are clipped to the growing surface by layers of the bubble's own size (ReplyMorphWords),
  // so the padding moves from the bubble onto the words inside them. The layout is the same.
  const padded = morph.active && className.includes(BUBBLE_PADDING);
  const ghost = useContext(SendGhostContext);
  const targetRef = flightId ? ghost?.targetFor(flightId) : undefined;
  const snapshot = useLatest(children);
  const revealed = ghost?.revealed;
  // Hidden until the ghost of this send lands on it, then shown in that same frame.
  const hidesForGhost = useAnimatedStyle(() => ({
    opacity: sendRowHidden(revealed?.get(), flightId) ? 0 : 1,
  }));
  const register = ghost?.register;
  // The ghost lays its copy of the words out in the room the row's words keep, so a bubble sized to its
  // lines doesn't break them anew in the narrower copy (iOS can move a word down to spare a short last line).
  const ghostRoom = fitWidth !== null ? roomWidth : null;
  useLayoutEffect(() => {
    if (!flightId || !register) return;
    register({
      id: flightId,
      children: ghostRoom === null ? snapshot.current : <View style={{ width: ghostRoom }}>{snapshot.current}</View>,
    });
  }, [flightId, register, snapshot, ghostRoom]);
  return (
    <Animated.View
      ref={morph.active ? morph.rootRef : targetRef}
      collapsable={flightId || morph.active ? false : undefined}
      className={padded ? className.replace(BUBBLE_PADDING, "") : className}
      style={[
        style,
        BUBBLE_CORNER,
        flightId ? hidesForGhost : undefined,
        // The surface starts on the pill, which can reach past a short reply.
        morph.morphing ? MORPH_ROOM : undefined,
        collapsed ? FOLDED : undefined,
        fitWidth !== null ? { width: fitWidth + BUBBLE_SIDES } : undefined,
      ]}
    >
      {agent ? (
        <Animated.View
          pointerEvents="none"
          className={morph.active ? "border-border" : fill ? undefined : "bg-control/60"}
          style={[
            BUBBLE_CORNER,
            StyleSheet.absoluteFill,
            REPLY_ORIGIN,
            morph.active ? MORPH_CLIPS : fill ? { backgroundColor: fill } : null,
            morph.active ? morph.surface : background,
          ]}
        >
          {/* The growing surface's fill comes in on its own, so it can start clear like its pill. */}
          {morph.active ? (
            <Animated.View
              className={fill ? undefined : "bg-control/60"}
              style={[StyleSheet.absoluteFill, fill ? { backgroundColor: fill } : null, morph.fill]}
            />
          ) : null}
          {morph.label}
        </Animated.View>
      ) : null}
      {morph.active ? (
        <ReplyMorphWords morph={morph.words} className={padded ? BUBBLE_PADDING : undefined}>
          {words}
        </ReplyMorphWords>
      ) : (
        words
      )}
    </Animated.View>
  );
}

interface ChatMessageListProps {
  target: ChatTarget;
  bubbleSurface: string;
  swipeGesture?: ChatSwipeGesture;
  pullShift?: SharedValue<number>;
  pullGesture?: PanGesture;
  accessibilityHidden?: boolean;
  activity?: MobileAgentActivity;
  activities?: MobileAgentActivity[];
  agents: MobileAgent[];
  motion: ChatMotion;
  sendGhost?: SendGhostRegistration;
  composerEdge?: ComposerEdge;
  sending: boolean;
  awaitingTurn: boolean;
  keyboardOffset: number;
  canSend: boolean;
  online: boolean;
  appActive: boolean;
  activeTurnId: string | null;
  turnSummaries?: ReadonlyMap<string, TurnStepsSummary>;
  onOpenTurn?: (turnId: string) => void;
  onOpenSubagents?: (messageId: string) => void;
  onOpenMemoryChanges?: (messageId: string) => void;
  onKeepWorking?: () => void;
  questionForm?: QuestionPromptController;
  onSelectQuestion?: (messageId: string) => void;
  selectableQuestionIds?: ReadonlySet<string>;
  activityAccessory?: ReactNode;
  approvals?: readonly PendingApproval[];
  browserRequests?: readonly BrowserTakeoverRequest[];
  serverName?: string;
  onRespondApproval?: (approval: PendingApproval, decision: ApprovalDecision) => Promise<void>;
  readsWholeApprovals?: boolean;
  onLoadWholeApproval?: (approval: PendingApproval) => Promise<void>;
  foreground: ViewStyle["backgroundColor"];
  historyState: "ready" | "connecting" | "waiting" | "loading" | "error";
  catchingUp?: boolean;
  messages: ChatMessage[];
  messageAliases: ReadonlyMap<string, string>;
  referenceMessages: ChatMessage[];
  hasOlder: boolean;
  olderCursor: string | number | null;
  olderLoading: boolean;
  olderError: boolean;
  onLoadOlder: () => void;
  muted: ViewStyle["backgroundColor"];
  showStarter: boolean;
  topInset: number;
  onRetryHistory: () => void;
  onReply?: (message: ChatBubbleMessage) => void;
  onBranch?: (message: ChatBubbleMessage) => void;
  onDeleteMessage?: (message: ChatBubbleMessage) => Promise<void>;
  deletesAnyMessage?: boolean;
  onMarkUnread?: (message: ChatBubbleMessage) => void;
  markUnreadMessageIds?: ReadonlySet<string>;
  onTogglePin?: (message: ChatBubbleMessage, pinned: boolean) => Promise<void>;
  pinnedMessageIds?: ReadonlySet<string>;
  unreadLineMessageIds?: ReadonlySet<string> | null;
  sendChannels?: readonly { id: string; name: string }[];
  onSendToChannel?: (message: ChatBubbleMessage, channelId: string) => void;
  branchPoints?: ReadonlySet<string>;
  branchDivider?: { afterId: string; label: string | null } | null;
  onOpenBranchSource?: () => void;
  onReact?: (message: ChatBubbleMessage, emoji: string | null) => Promise<void>;
  selectingMessageId?: string | null;
  onSelectText?: (message: ChatBubbleMessage) => void;
  onSelectionChange?: (selected: string) => void;
  onDismissSelection?: () => void;
  upload?: {
    messageId: string;
    completed: number;
    current: number;
    cancelling: boolean;
    cancel: () => void;
  } | null;
  outboxStatuses?: ReadonlyMap<string, OutboxRowStatus>;
  focusMessageId?: string | null;
  focusUnread?: boolean;
  focusOffset?: number | null;
  onFocusPlaced?: () => void;
  placeKey?: string | null;
  placeTail?: string | null;
}

type ChatUpload = NonNullable<ChatMessageListProps["upload"]>;

interface MessageRowShared {
  agents: MobileAgent[];
  agentsById: ReadonlyMap<string, MobileAgent>;
  serverId: string;
  remoteContent: boolean;
  muted: ViewStyle["backgroundColor"];
  themeMuted: string;
  foreground: ViewStyle["backgroundColor"];
  userForeground: string;
  userBubbleStyle: ComponentProps<typeof Animated.View>["style"] | undefined;
  attachmentTint: AttachmentTint | undefined;
  bubbleTone: BubbleTone | undefined;
  plainBubbleFill: string | undefined;
  solidBubbleSurface: string | undefined;
  screenReaderEnabled: boolean;
  replySession: { progress: Map<string, number>; revealed: Set<string> };
  markRevealed: (id: string) => void;
  replyHaptics: ReturnType<typeof useReplyHaptics>;
  canReply: boolean;
  canReact: boolean;
  canDelete: boolean;
  deletesAny: boolean;
  canMarkUnread: boolean;
  canPin: boolean;
  sendChannels: readonly { id: string; name: string }[];
  canSelectText: boolean;
  canSelectQuestion: boolean;
  selectableQuestionIds: ReadonlySet<string> | undefined;
  listWidth: number;
  fileAgentId: string | undefined;
  turnAttachments: (turnId: string, speakerId: string | undefined) => AttachmentSummary[];
  chatAttachments: () => AttachmentSummary[];
  openSubagents: ((messageId: string) => void) | undefined;
  openMemoryChanges: ((messageId: string) => void) | undefined;
  keepWorking: (() => void) | undefined;
  openFile: (
    file: MessageFileTarget,
    written: MessageFileTarget | null,
    attachment: AttachmentSummary | undefined,
    missingFileAttachment: AttachmentSummary | undefined,
  ) => Promise<void>;
  actions: {
    reply: (message: ChatBubbleMessage) => void;
    branch: (message: ChatBubbleMessage) => void;
    selectQuestion: (messageId: string) => void;
    react: (message: ChatBubbleMessage, emoji: string | null) => Promise<void>;
    delete: (message: ChatBubbleMessage) => Promise<void>;
    markUnread: (message: ChatBubbleMessage) => void;
    togglePin: (message: ChatBubbleMessage, pinned: boolean) => Promise<void>;
    marksUnread: (message: ChatBubbleMessage) => boolean;
    sendToChannel: (message: ChatBubbleMessage, channelId: string) => void;
    selectText: (message: ChatBubbleMessage) => void;
    selectionChange: (selected: string) => void;
    selectionArea: (view: ViewInstance | null) => void;
  };
}

function ContextResetMarkerRow({ muted }: { muted: ViewStyle["backgroundColor"] }) {
  const { t } = useText();
  return (
    <View accessible className="flex-row items-center gap-3 py-2">
      <View className="h-px flex-1" style={{ backgroundColor: muted, opacity: 0.35 }} />
      <Typography.Paragraph type="body-sm" style={{ color: muted }}>
        {t("mobile.chat.contextReset")}
      </Typography.Paragraph>
      <View className="h-px flex-1" style={{ backgroundColor: muted, opacity: 0.35 }} />
    </View>
  );
}

const LINE_EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const UNREAD_BADGE_IN = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.9 }] },
  100: { opacity: 1, transform: [{ scale: 1 }], easing: LINE_EASE_OUT },
})
  .duration(200)
  .reduceMotion(ReduceMotion.System);
const UNREAD_LINE_IN = new Keyframe({
  0: { opacity: 0, transform: [{ scaleX: 0 }] },
  100: { opacity: 1, transform: [{ scaleX: 1 }], easing: LINE_EASE_OUT },
})
  .duration(340)
  .delay(60)
  .reduceMotion(ReduceMotion.System);
const LINE_BEFORE_ORIGIN = END_X === 1 ? "100% 50%" : "0% 50%";
const LINE_AFTER_ORIGIN = END_X === 1 ? "0% 50%" : "100% 50%";

function UnreadLineRow({
  rowId,
  color,
  animated,
}: {
  rowId: string;
  color: string | undefined;
  animated: Set<string>;
}) {
  const { t } = useText();
  const [arrives] = useState(() => !animated.has(rowId));
  useEffect(() => {
    animated.add(rowId);
  }, [animated, rowId]);
  const line = color ? { backgroundColor: color } : undefined;
  return (
    <View
      accessible
      accessibilityLabel={t("mobile.chat.unread.lineLabel")}
      className="flex-row items-center gap-2 pt-1 pb-3"
    >
      <Animated.View
        entering={arrives ? UNREAD_LINE_IN : undefined}
        className="h-px flex-1 bg-accent"
        style={[{ transformOrigin: LINE_BEFORE_ORIGIN }, line]}
      />
      <Animated.View entering={arrives ? UNREAD_BADGE_IN : undefined}>
        <Typography.Paragraph
          type="body-xs"
          className="font-semibold text-accent"
          style={color ? { color } : undefined}
        >
          {t("mobile.chat.unread.line")}
        </Typography.Paragraph>
      </Animated.View>
      <Animated.View
        entering={arrives ? UNREAD_LINE_IN : undefined}
        className="h-px flex-1 bg-accent"
        style={[{ transformOrigin: LINE_AFTER_ORIGIN }, line]}
      />
    </View>
  );
}

function BranchDividerRow({
  label,
  onOpen,
  muted,
}: {
  label: string | null;
  onOpen: (() => void) | undefined;
  muted: ViewStyle["backgroundColor"];
}) {
  const { t } = useText();
  const text =
    label === null
      ? t("mobile.chat.threads.branchedFromDeleted")
      : t("mobile.chat.threads.branchedFrom", { title: label });
  const content = (
    <>
      <View className="h-px flex-1" style={{ backgroundColor: muted, opacity: 0.35 }} />
      <GitFork size={14} color={String(muted)} />
      <Typography.Paragraph type="body-sm" numberOfLines={1} className="shrink" style={{ color: muted }}>
        {text}
      </Typography.Paragraph>
      <View className="h-px flex-1" style={{ backgroundColor: muted, opacity: 0.35 }} />
    </>
  );
  if (label === null || !onOpen)
    return (
      <View accessible accessibilityLabel={text} className="flex-row items-center gap-2 pt-4 pb-2">
        {content}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={text}
      onPress={() => {
        void haptics.selection();
        onOpen();
      }}
      className="flex-row items-center gap-2 pt-4 pb-2"
      style={({ pressed }) => (pressed ? { opacity: 0.6 } : undefined)}
    >
      {content}
    </Pressable>
  );
}

function playbackEligible(message: VisibleMessage) {
  return (
    message.kind === "message" &&
    message.author === "agent" &&
    (message.streaming || message.status === "completed") &&
    !message.superseded &&
    !message.progress &&
    (!message.speaker || message.speaker.kind === "agent")
  );
}

function isBareReply(message: VisibleMessage): boolean {
  return (
    message.kind === "message" &&
    message.author === "agent" &&
    !message.speaker &&
    !message.sender &&
    !message.replyToMessageId &&
    !message.attachments?.length &&
    !message.imageGeneration &&
    !message.videoGeneration
  );
}

function awaitingFirstWord(
  message: VisibleMessage,
  playing: boolean,
  revealed: boolean,
  progress: ReadonlyMap<string, number>,
) {
  return (
    playing &&
    !revealed &&
    message.kind === "message" &&
    playbackEligible(message) &&
    (progress.get(message.id) ?? 0) === 0 &&
    message.body.trim().length > 0
  );
}

const MessageRow = memo(function MessageRow({
  message,
  source,
  questionForm,
  upload,
  outbox,
  selecting = false,
  arriving,
  animate,
  playing,
  playbackResumes,
  playbackPaused,
  revealed,
  handingOff,
  pinned,
  branchable,
  canAnswer,
  shared,
}: {
  message: MessageRowMessage;
  arriving: boolean;
  animate: boolean;
  playing: boolean;
  playbackResumes: boolean;
  playbackPaused: boolean;
  revealed: boolean;
  handingOff: boolean;
  pinned: boolean;
  branchable: boolean;
  canAnswer: boolean;
  source?: ChatMessage;
  questionForm?: QuestionPromptController;
  upload?: ChatUpload;
  outbox?: OutboxRowStatus;
  selecting?: boolean;
  shared: MessageRowShared;
}) {
  const { t } = useText();
  const [selectionHeight, setSelectionHeight] = useState(0);
  const waiting = handingOff || awaitingFirstWord(message, playing, revealed, shared.replySession.progress);
  const { entrance, delay } = useArrivalEntrance(message.id, arriving);
  const flightId = useContext(SendGhostContext)?.ids.includes(message.id) ? message.id : undefined;
  const reducedMotion = useReducedMotion();
  // A live reply rises from under the composer like a sent message: one that waited for its first
  // word, one that streams in, one that arrives whole and each row of a batch. A sent message with no
  // ghost of its text, such as one with photos or files, comes up from the composer on the same curve.
  const emerges = useRef(false);
  // One that waited took the thinking row's place, and blooms there.
  const tookOver = useRef(false);
  if (message.kind === "message" && message.author === "agent" && (waiting || entrance)) emerges.current = true;
  // Decided on the first frame: the ghost leaves the context once it lands, and the row must not
  // start an entrance then.
  const [ghostless] = useState(() => !flightId);
  if (message.kind === "message" && message.author === "user" && entrance && ghostless && !reducedMotion)
    emerges.current = true;
  if (message.kind === "message" && message.author === "agent" && waiting) tookOver.current = true;
  const rises = emerges.current && !waiting;
  // Decided once, on the frame the reply unfolds: with its own waiting row's surface still there, the
  // bubble grows out of it. Otherwise the reply enters as it always did.
  const pills = useContext(ReplyPillsContext);
  // The lab duet: a reply grows out of its waiting row's pill, as in the chat. A bubble with no pill to
  // grow from pops out of its tail corner instead.
  const duet = useContext(ChatMotionTuningContext).duetWaiting;
  // Decided on the first frame: a reply that arrives as the list catches up on return rises from the
  // composer, without a bloom, pill or pop.
  const resuming = useContext(ResumeArrivalContext);
  const [caughtUp] = useState(() => resuming && entrance);
  // A memory line that arrives live rises from the composer like a reply, instead of appearing in
  // place. It waits a beat, so with the end of a reply it comes up after the reply's last change
  // rather than in the same frame.
  const [memoryRises] = useState(() => message.kind === "memory-changes" && entrance && !reducedMotion);
  // A short update the agent sends on its way (a progress bubble) shows whole, with no wait for a first
  // word. It grows out of the waiting row too, which stays below it while the task goes on.
  const update = message.kind === "message" && message.author === "agent" && !!message.progress && entrance;
  const pillRef = useRef<ReplyPill | null | undefined>(undefined);
  if (pillRef.current === undefined && rises)
    pillRef.current =
      (tookOver.current || update) && !caughtUp && !reducedMotion && message.kind === "message"
        ? replyPillFor(pills, message.speaker?.id, message.id, !tookOver.current)
        : null;
  const pill = pillRef.current ?? null;
  const bubble = message.kind === "message" && !outbox && !message.streaming && !waiting ? message : null;
  const selectable = Boolean(bubble?.body.trim()) && shared.canSelectText;
  const messageActions = useMessageActions(
    bubble?.progress
      ? // A progress update is a step of its turn, as on desktop: no reply, reaction or delete.
        {
          messageId: bubble.id,
          copyText: () => messageCopyText(bubble),
          createdAt: bubble.createdAt,
          onSelectText: selectable ? () => shared.actions.selectText(bubble) : undefined,
          readAloudId: bubble.id,
        }
      : bubble
        ? {
            messageId: bubble.id,
            copyText: () => messageCopyText(bubble),
            createdAt: bubble.createdAt,
            reactions: bubble.reactions,
            onReact: shared.canReact ? (emoji) => shared.actions.react(bubble, emoji) : undefined,
            onReply: shared.canReply ? () => shared.actions.reply(bubble) : undefined,
            onBranch: branchable ? () => shared.actions.branch(bubble) : undefined,
            onSelectText: selectable ? () => shared.actions.selectText(bubble) : undefined,
            onDelete:
              shared.canDelete && (shared.deletesAny || bubble.mine) ? () => shared.actions.delete(bubble) : undefined,
            onMarkUnread:
              shared.canMarkUnread && bubble.author === "agent" && shared.actions.marksUnread(bubble)
                ? () => shared.actions.markUnread(bubble)
                : undefined,
            pinned,
            onTogglePin: shared.canPin ? () => shared.actions.togglePin(bubble, !pinned) : undefined,
            sendToChannel:
              shared.sendChannels.length > 0 && bubble.body.trim()
                ? {
                    channels: shared.sendChannels,
                    onSend: (channelId) => shared.actions.sendToChannel(bubble, channelId),
                  }
                : undefined,
            readAloudId: bubble.author === "agent" ? bubble.id : undefined,
            files: bubble.attachments?.length
              ? { serverId: shared.serverId, attachments: bubble.attachments }
              : undefined,
          }
        : null,
  );
  const {
    agents,
    agentsById,
    serverId,
    muted,
    themeMuted,
    foreground,
    userForeground,
    userBubbleStyle,
    plainBubbleFill,
    solidBubbleSurface,
    replySession,
    markRevealed,
    replyHaptics,
    actions,
  } = shared;
  const eligible = playbackEligible(message);
  const enabled = eligible && playing;
  const complete = message.kind === "message" && message.status === "completed";
  const playback = useMemo(
    () =>
      eligible
        ? {
            id: message.id,
            complete,
            progress: replySession.progress,
            enabled,
            active: playbackResumes,
            paused: playbackPaused,
            revealed,
            onWord: (word: string, index: number) => {
              markRevealed(message.id);
              replyHaptics.onWord(word, index);
            },
            onFlush: () => {
              markRevealed(message.id);
              replyHaptics.onFlush();
            },
            onComplete: replyHaptics.onComplete,
          }
        : undefined,
    [
      eligible,
      message.id,
      complete,
      replySession.progress,
      enabled,
      playbackResumes,
      playbackPaused,
      revealed,
      markRevealed,
      replyHaptics,
    ],
  );
  const speaker = message.kind === "message" && message.speaker ? agentsById.get(message.speaker.id) : undefined;
  const fileAgentId = message.kind !== "message" ? undefined : message.speaker ? speaker?.id : shared.fileAgentId;
  const fileBody = message.kind === "message" ? message.body : "";
  const finishedBody = message.kind !== "message" || !isStreamingReply(message);
  const looseTables = message.kind === "message";
  const tableOutside = useMemo(
    () => chatMarkdownHasTable(fileBody, finishedBody, looseTables),
    [fileBody, finishedBody, looseTables],
  );
  const openFile = shared.openFile;
  const turnAttachments = shared.turnAttachments;
  const chatAttachments = shared.chatAttachments;
  const agentMessage = message.kind === "message" && message.author === "agent" ? message : undefined;
  const fileAttachments = agentMessage?.attachments;
  const fileTurnId = agentMessage?.turnId;
  const fileSpeakerId = agentMessage?.speaker?.id;
  const bodyDirectory = useMemo(() => messageFileDirectory(fileBody), [fileBody]);
  const directoryPath = bodyDirectory?.path;
  const directoryKind = bodyDirectory?.kind;
  const openMessageFile = useMemo<OpenMessageFile>(() => {
    const directory = directoryPath && directoryKind ? { path: directoryPath, kind: directoryKind } : null;
    const turnAttachmentNamed = (name: string) =>
      fileTurnId ? onlyAttachmentNamed(turnAttachments(fileTurnId, fileSpeakerId), name) : undefined;
    const attachmentOf = (file: MessageFileTarget) => {
      const name = messageTargetFileName(file);
      return fileAttachments?.find((attachment) => attachment.name === name) ?? turnAttachmentNamed(name);
    };
    const chatAttachmentOf = (file: MessageFileTarget) =>
      onlyAttachmentNamed(chatAttachments(), messageTargetFileName(file));
    return {
      code: (text) => {
        const target = messageFileTarget(text, directory, fileAgentId);
        return target
          ? () => void openFile(target.file, target.written, attachmentOf(target.file), chatAttachmentOf(target.file))
          : null;
      },
      link: (href) => {
        const target = messageLinkFileTargets(href, fileAgentId);
        if (!target) return null;
        return () =>
          void openFile(
            target.file,
            target.written,
            (target.written && attachmentOf(target.written)) || attachmentOf(target.file),
            (target.written && chatAttachmentOf(target.written)) || chatAttachmentOf(target.file),
          );
      },
    };
  }, [
    directoryPath,
    directoryKind,
    fileAgentId,
    fileAttachments,
    fileTurnId,
    fileSpeakerId,
    turnAttachments,
    chatAttachments,
    openFile,
  ]);
  const memberColor =
    message.kind === "message" && message.sender ? avatarHeadColor(message.sender.id, null) : undefined;
  const tone =
    message.kind === "message" && message.author === "user" && userBubbleStyle && !memberColor
      ? shared.bubbleTone
      : undefined;
  const textColor = tone ? userForeground : foreground;
  const chipFiles = useMemo(
    () =>
      message.kind === "message" && message.author === "agent" && finishedBody && message.attachments?.length
        ? messageChipFileNames(fileBody, fileAgentId)
        : null,
    [message, finishedBody, fileBody, fileAgentId],
  );
  const files =
    message.kind === "message"
      ? (
          (message.imageGeneration || message.videoGeneration ? message.attachments?.slice(1) : message.attachments) ??
          []
        ).filter((attachment) => !chipFiles?.has(attachment.name))
      : [];
  const gallery = message.kind === "message" ? files.filter(isStackImage) : [];
  const fileUpload = (attachment: AttachmentSummary) =>
    upload ? uploadProgressAt(files.indexOf(attachment), upload.completed, upload.current) : undefined;
  // A lone photo or video, or a stack of photos, holds its cancel button on its own frame. A line under
  // it would leave the row as soon as the upload ended, and the row would shrink while the list rests on it.
  const lone = files.length === 1 ? files[0] : undefined;
  const framed =
    lone !== undefined
      ? isStackImage(lone) || lone.mimeType.startsWith("video/")
      : files.length > 1 && gallery.length === files.length;
  const uploadCancel =
    upload && framed
      ? {
          cancel: upload.cancel,
          cancelling: upload.cancelling,
          label: upload.cancelling
            ? t("mobile.chat.upload.cancelling")
            : t("mobile.chat.upload.cancel", { completed: upload.completed, total: files.length }),
        }
      : undefined;
  const markdownProps = {
    agents,
    body: fileBody,
    finished: finishedBody,
    selectable: message.kind === "message" && message.author === "user" && !bubble,
    color: textColor,
    tone,
    playback,
    animationEnabled: animate,
    align: message.kind === "message" && message.author === "user" ? ("end" as const) : ("start" as const),
    literalWordStars: message.kind === "message" && message.author === "user",
    looseTables,
    remoteContent: shared.remoteContent,
  };
  const fits = useMemo(
    () => message.kind === "message" && chatMarkdownFits(fileBody, finishedBody),
    [message.kind, fileBody, finishedBody],
  );
  const bubbleFor = useCallback(
    (children: ReactNode, key?: string) =>
      message.kind === "message" ? (
        <ChatBubble
          key={key}
          agent={message.author === "agent"}
          fill={plainBubbleFill}
          collapsed={waiting}
          pill={key === undefined ? pill : null}
          streaming={key === undefined && message.streaming}
          flightId={key === undefined && !selecting ? flightId : undefined}
          fits={key === undefined && fits ? shared.listWidth : undefined}
          className={
            message.author === "user"
              ? `max-w-full self-end px-4 py-3 ${userBubbleStyle || memberColor || plainBubbleFill ? "" : "bg-control/60"}`
              : `max-w-full self-start ${waiting ? "" : BUBBLE_PADDING}`
          }
          style={[
            { borderCurve: "circular", overflow: "hidden" },
            message.author === "user" && message.attachments?.length
              ? { maxWidth: shared.listWidth * USER_BUBBLE_WIDTH }
              : undefined,
            message.author === "user"
              ? memberColor
                ? {
                    backgroundColor:
                      (solidBubbleSurface && mixColor(solidBubbleSurface, memberColor, MEMBER_BUBBLE_SHARE)) ||
                      `${memberColor}38`,
                  }
                : (userBubbleStyle ?? (plainBubbleFill ? { backgroundColor: plainBubbleFill } : undefined))
              : undefined,
          ]}
        >
          {children}
        </ChatBubble>
      ) : null,
    [
      message,
      waiting,
      pill,
      shared.listWidth,
      userBubbleStyle,
      memberColor,
      plainBubbleFill,
      solidBubbleSurface,
      flightId,
      selecting,
      fits,
    ],
  );
  const sentTable = useCallback(
    (table: ReactNode, key: string) => (
      <View key={key} className="self-end" style={{ width: shared.listWidth * USER_BUBBLE_WIDTH }}>
        {table}
      </View>
    ),
    [shared.listWidth],
  );
  const tableOnColor = useCallback(
    (card: ReactNode) => (
      <Animated.View style={[{ borderRadius: 16, borderCurve: "continuous", overflow: "hidden" }, userBubbleStyle]}>
        {card}
      </Animated.View>
    ),
    [userBubbleStyle],
  );
  const rendered =
    message.kind === "routine" ? (
      <RoutineMarkerRow key={message.id} message={message} />
    ) : message.kind === "routine-run-group" ? (
      <RoutineRunGroupRow key={message.id} group={message} />
    ) : message.kind === "context-reset" ? (
      <ContextResetMarkerRow key={message.id} muted={muted} />
    ) : message.kind === "no-answer" ? (
      <NoAnswerNotice key={message.id} text={message.text} />
    ) : message.kind === "plan-stopped" ? (
      <PlanStoppedNotice
        key={message.id}
        text={message.text}
        onKeepWorking={canAnswer ? shared.keepWorking : undefined}
      />
    ) : message.kind === "app-suggestion" ? (
      <ChatAppSuggestion key={message.id} serverId={serverId} messageId={message.id} appId={message.appId} />
    ) : message.kind === "mcp-sign-in" ? (
      <ChatMcpSignIn key={message.id} serverId={serverId} messageId={message.id} mcpServerId={message.mcpServerId} />
    ) : message.kind === "skill" ? (
      <SkillEventRow key={message.id} message={message} />
    ) : message.kind === "site" ? (
      <SiteEventRow key={message.id} message={message} />
    ) : message.kind === "notice" ? (
      <NoticeRow key={message.id} message={message} />
    ) : message.kind === "compaction" ? (
      <CompactionRow key={message.id} message={message} entering={entrance} />
    ) : message.kind === "activity-group" ? (
      <ChatActivityGroup
        key={message.id}
        group={message}
        agents={agents}
        agentsById={agentsById}
        fade={entrance && arriving}
      />
    ) : message.kind === "exchange-group" ? (
      <ChatExchangeGroup key={message.id} group={message} agents={agents} agentsById={agentsById} />
    ) : message.kind === "exchange" || message.kind === "channel-routing" ? (
      <ChatExchangeMarker key={message.id} message={message} agents={agents} agentsById={agentsById} />
    ) : message.kind === "plan" ? (
      <ChatPlan key={message.id} message={message} />
    ) : message.kind === "subagents" ? (
      <ChatSubagents key={message.id} message={message} onOpen={shared.openSubagents} />
    ) : message.kind === "memory-changes" ? (
      <ChatMemoryChanges key={message.id} message={message} onOpen={shared.openMemoryChanges} />
    ) : message.kind === "question" ? (
      <ChatQuestionPrompt
        key={message.id}
        serverId={serverId}
        prompt={message.prompt}
        uiBlock={message.uiBlock}
        controller={questionForm}
        canSend={canAnswer}
        onActivate={
          shared.canSelectQuestion && (shared.selectableQuestionIds?.has(message.id) ?? true)
            ? () => actions.selectQuestion(message.id)
            : undefined
        }
      />
    ) : (
      <Animated.View
        key={message.id}
        entering={
          entrance && !rises
            ? message.author === "user"
              ? flightId
                ? undefined
                : userEntrance(delay)
              : reducedMotion
                ? REDUCED_FADE_IN
                : FadeIn.delay(delay)
                    .duration(CHAT_MOTION.replyAppear)
                    .easing(CHAT_EASE_OUT)
                    .reduceMotion(ReduceMotion.System)
            : undefined
        }
        className={
          message.author === "user" ? "max-w-full items-end self-end gap-2" : "max-w-full items-start self-start gap-2"
        }
        style={{ borderCurve: "circular" }}
      >
        {memberColor && message.sender ? (
          <Typography.Paragraph type="body-xs" className="shrink px-1" numberOfLines={1} style={{ color: memberColor }}>
            {message.sender.name.trim() || t("mobile.chat.speaker.memberFallback")}
          </Typography.Paragraph>
        ) : null}
        {message.speaker && message.author !== "user" ? (
          <View className="flex-row items-center gap-1 px-1">
            {message.speaker.kind === "agent" ? (
              <BloubAvatarThumbnail
                agentId={speaker?.id}
                serverId={speaker?.serverId}
                seed={speaker?.avatarSeed ?? message.speaker.id}
                hue={speaker?.avatarHue ?? null}
                color={speaker?.avatarColor ?? null}
                size={20}
              />
            ) : null}
            <Typography.Paragraph type="body-xs" className="shrink text-muted" numberOfLines={1}>
              {message.superseded
                ? t("mobile.chat.speaker.superseded", { name: message.speaker.name })
                : message.speaker.name}
            </Typography.Paragraph>
          </View>
        ) : null}
        {message.imageGeneration ? (
          <ChatImageGeneration
            generation={message.imageGeneration}
            status={imageGenerationStatus(message.streaming, message.status)}
            attachment={message.attachments?.[0]}
            serverId={serverId}
          />
        ) : null}
        {message.videoGeneration ? (
          <ChatVideoGeneration
            generation={message.videoGeneration}
            status={imageGenerationStatus(message.streaming, message.status)}
            attachment={message.attachments?.[0]}
            serverId={serverId}
          />
        ) : null}
        {gallery.length > 1 ? (
          <ChatImageGallery
            attachments={gallery}
            uploads={upload ? gallery.map(fileUpload) : undefined}
            uploadCancel={uploadCancel}
            serverId={serverId}
            alignment={message.author === "user" ? "right" : "left"}
          />
        ) : null}
        {(gallery.length > 1 ? files.filter((attachment) => !isStackImage(attachment)) : files).map((attachment) => {
          const view = (
            <ChatAttachmentView
              key={attachment.id}
              attachment={attachment}
              serverId={serverId}
              alignment={message.author === "user" ? "right" : "left"}
              upload={fileUpload(attachment)}
              uploadCancel={uploadCancel}
              tint={shared.attachmentTint}
              visual={message.visual}
            />
          );
          // A photo sent on its own lands here from its composer tile. The frame stays in the tree after
          // the flight, so the photo is not drawn again.
          return message.kind === "message" &&
            message.author === "user" &&
            files.length === 1 &&
            gallery.length === 1 ? (
            <PhotoFlightTarget key={attachment.id} flightId={flightId}>
              {view}
            </PhotoFlightTarget>
          ) : (
            view
          );
        })}
        {upload && !uploadCancel && upload.completed < (message.attachments?.length ?? 0) ? (
          <Button variant="ghost" size="sm" className="self-end" isDisabled={upload.cancelling} onPress={upload.cancel}>
            <Button.Label>
              {upload.cancelling
                ? t("mobile.chat.upload.cancelling")
                : t("mobile.chat.upload.cancel", {
                    completed: upload.completed,
                    total: message.attachments?.length ?? 0,
                  })}
            </Button.Label>
          </Button>
        ) : null}
        {message.body.trim() ? (
          tableOutside && !selecting ? (
            <ChatFileActionsContext value={openMessageFile}>
              <ChatMarkdown
                {...markdownProps}
                renderText={bubbleFor}
                renderTable={message.kind === "message" && message.author === "user" ? sentTable : undefined}
                tableFrame={tone ? tableOnColor : undefined}
                chartWidth={
                  message.kind === "message" && message.author === "user"
                    ? undefined
                    : shared.listWidth * AGENT_CHART_WIDTH
                }
              />
            </ChatFileActionsContext>
          ) : (
            bubbleFor(
              <View style={selecting ? { minHeight: selectionHeight } : undefined}>
                <View
                  style={selecting ? { opacity: 0 } : undefined}
                  accessibilityElementsHidden={selecting}
                  importantForAccessibility={selecting ? "no-hide-descendants" : "auto"}
                >
                  <ChatFileActionsContext value={openMessageFile}>
                    <ChatMarkdown {...markdownProps} />
                  </ChatFileActionsContext>
                </View>
                {selecting ? (
                  <ChatSelectableText
                    text={markdownPlainText(message.body)}
                    color={textColor}
                    onHeight={setSelectionHeight}
                    onSelectionChange={actions.selectionChange}
                  />
                ) : null}
              </View>,
            )
          )
        ) : null}
      </Animated.View>
    );
  if (message.kind !== "message")
    return memoryRises ? (
      <ComposerEmerge rise delay={Math.max(delay, MEMORY_LINE_DELAY_MS)}>
        {rendered}
      </ComposerEmerge>
    ) : (
      rendered
    );
  const shown = rises ? (
    <ComposerEmerge
      rise
      bloom={tookOver.current && !caughtUp}
      morph={pill !== null}
      pop={duet && pill === null && !caughtUp ? (message.author === "agent" ? "left" : "right") : undefined}
      delay={entrance ? delay : 0}
    >
      {rendered}
    </ComposerEmerge>
  ) : (
    rendered
  );
  const withReactions =
    messageActions.open && messageActions.shown.length > 0 ? (
      <View className="mb-5">
        {shown}
        <ChatMessageReactions
          align={message.author === "user" ? "end" : "start"}
          reactions={messageActions.shown}
          agentsById={agentsById}
          onReact={messageActions.react}
        />
      </View>
    ) : (
      shown
    );
  const replyPreview =
    source?.kind === "message"
      ? mentionDraft(source.body).text || t("mobile.chat.reply.attachment")
      : t("mobile.chat.reply.unavailable");
  // A sent bubble may be as wide as the list: the composer's card is, so the bubble's text is as wide as the
  // field's and every line breaks where it did while typed.
  return (
    <View
      key={message.id}
      ref={selecting ? actions.selectionArea : undefined}
      className={message.author === "agent" ? "max-w-full self-start gap-1" : "max-w-full self-end gap-1"}
    >
      {message.replyToMessageId ? (
        <View className={`flex-row items-center gap-1 ${message.author === "user" ? "self-end" : "self-start"}`}>
          <CornerUpRight size={14} color={themeMuted} style={MIRROR_IN_RTL} />
          <Typography.Paragraph
            type="body-xs"
            numberOfLines={1}
            className="shrink text-muted"
            style={lineDirectionStyle(replyPreview)}
            accessibilityLabel={t("mobile.chat.reply.to", { text: replyPreview })}
          >
            {replyPreview}
          </Typography.Paragraph>
        </View>
      ) : null}
      {message.author === "agent" ? (
        <ChatMessageGesture
          selecting={selecting}
          onReply={shared.canReply && !message.progress ? () => actions.reply(message) : undefined}
          onHold={messageActions.open}
        >
          {withReactions}
        </ChatMessageGesture>
      ) : outbox ? (
        <OutboxMessageMenu status={outbox} maxWidth={shared.listWidth}>
          {rendered}
        </OutboxMessageMenu>
      ) : (
        <ChatMessageGesture
          align="end"
          selecting={selecting}
          onReply={shared.canReply ? () => actions.reply(message) : undefined}
          onHold={messageActions.open}
        >
          {withReactions}
        </ChatMessageGesture>
      )}
      {message.author === "user" && message.status === "failed" ? (
        <TurnFailure
          reason={message.failureReason}
          link={message.failureLink}
          retry={message.failureRetry}
          serverId={shared.serverId}
          agentId={shared.fileAgentId}
        />
      ) : null}
      {message.author === "agent" && replyStopped(message.status) ? (
        <ReplyStoppedNotice onKeepWorking={canAnswer ? shared.keepWorking : undefined} />
      ) : null}
      {outbox ? <ChatOutboxStatus status={outbox} /> : null}
      {messageActions.open && shared.screenReaderEnabled ? (
        <ChatMessageActionsButton align={message.author === "user" ? "end" : "start"} onOpen={messageActions.open} />
      ) : null}
    </View>
  );
});

interface RowContextValue {
  shared: MessageRowShared;
  rows: readonly VisibleMessage[];
  canSend: boolean;
  keepWorkingRowId: string | null;
  pinnedIds: ReadonlySet<string>;
  branchPoints: ReadonlySet<string>;
  animationActive: boolean;
  playbackActive: boolean;
  playbackResumes: boolean;
  playbackPaused: boolean;
  arrivals: ReadonlySet<string>;
  revealedIds: ReadonlySet<string>;
  handoffIds: ReadonlySet<string>;
  messagesById: ReadonlyMap<string, ChatMessage>;
  promptController: QuestionPromptController | undefined;
  upload: ChatUpload | null | undefined;
  outboxStatuses: ReadonlyMap<string, OutboxRowStatus> | undefined;
  selectingMessageId: string | null;
  turnSummaries: ReadonlyMap<string, TurnStepsSummary> | undefined;
  onOpenTurn: ((turnId: string) => void) | undefined;
  dayLabels: ReadonlyMap<string, string>;
  branchDivider: { rowId: string; label: string | null; onOpen: (() => void) | undefined } | null;
  unreadLineRowId: string | null;
  unreadLine: { color: string | undefined; animated: Set<string> };
  highlightedRowId: string | null;
  highlight: { color: string; shown: Set<string> };
}

const FOCUS_HIGHLIGHT_OPACITY = 0.16;
const FOCUS_HIGHLIGHT_IN_MS = 180;
const FOCUS_HIGHLIGHT_HOLD_MS = 900;
const FOCUS_HIGHLIGHT_OUT_MS = 700;
const FOCUS_HIGHLIGHT_IN = {
  duration: FOCUS_HIGHLIGHT_IN_MS,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.Never,
};
const FOCUS_HIGHLIGHT_OUT = {
  duration: FOCUS_HIGHLIGHT_OUT_MS,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.Never,
};

function FocusHighlight({ rowId, color, shown }: { rowId: string; color: string; shown: Set<string> }) {
  const opacity = useSharedValue(0);
  const [first] = useState(() => !shown.has(rowId));
  useEffect(() => {
    if (!first) return;
    shown.add(rowId);
    opacity.set(
      withSequence(
        withTiming(FOCUS_HIGHLIGHT_OPACITY, FOCUS_HIGHLIGHT_IN),
        withDelay(FOCUS_HIGHLIGHT_HOLD_MS, withTiming(0, FOCUS_HIGHLIGHT_OUT)),
      ),
    );
  }, [first, rowId, shown, opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  if (!first) return null;
  return (
    <Animated.View
      pointerEvents="none"
      className="absolute -inset-x-2 -top-1 rounded-2xl"
      style={[{ backgroundColor: color, bottom: CHAT_ROW_GAP - 4, borderCurve: "continuous" }, style]}
    />
  );
}

const RowContext = createContext<RowContextValue | null>(null);

const MESSAGE_TIME = { hour: "numeric", minute: "2-digit" } as const;

function MessageTime({ createdAt, reveal }: { createdAt: string; reveal: SharedValue<number> }) {
  const mounted = useContext(ChatTimesMountedContext);
  return mounted ? <MessageTimeLabel createdAt={createdAt} reveal={reveal} /> : null;
}

function MessageTimeLabel({ createdAt, reveal }: { createdAt: string; reveal: SharedValue<number> }) {
  const { format } = useText();
  const label = useMemo(() => {
    const at = messageTime(createdAt);
    return Number.isNaN(at) ? null : format.date(new Date(at), MESSAGE_TIME);
  }, [createdAt, format]);
  const style = useAnimatedStyle(() => {
    const distance = reveal.get();
    return {
      opacity: interpolate(distance, [MESSAGE_TIME_WIDTH * 0.25, MESSAGE_TIME_WIDTH], [0, 1], Extrapolation.CLAMP),
      transform: [{ translateX: Math.max(0, MESSAGE_TIME_WIDTH - distance) * END_X }],
    };
  });
  if (!label) return null;
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="absolute top-0 bottom-0 items-end justify-center"
      style={[{ end: -(LIST_PADDING - 12), width: MESSAGE_TIME_WIDTH }, style]}
    >
      <Typography.Paragraph type="body-xs" numberOfLines={1} className="text-muted">
        {label}
      </Typography.Paragraph>
    </Animated.View>
  );
}

function MessageWithTime({
  createdAt,
  reveal,
  children,
}: PropsWithChildren<{ createdAt: string | undefined; reveal: SharedValue<number> }>) {
  const moved = useAnimatedStyle(() => ({ transform: [{ translateX: -reveal.get() * END_X }] }));
  return (
    <View>
      <Animated.View style={moved}>{children}</Animated.View>
      {createdAt ? <MessageTime createdAt={createdAt} reveal={reveal} /> : null}
    </View>
  );
}

interface ChatRowBodyProps {
  message: VisibleMessage;
  highlight: { color: string; shown: Set<string> } | null;
  day: string | undefined;
  unreadLine: { color: string | undefined; animated: Set<string> } | null;
  turn: TurnStepsSummary | undefined;
  onOpenTurn: ((turnId: string) => void) | undefined;
  branchDivider: RowContextValue["branchDivider"];
  source: ChatMessage | undefined;
  questionForm: QuestionPromptController | undefined;
  upload: ChatUpload | undefined;
  outbox: OutboxRowStatus | undefined;
  selecting: boolean;
  arriving: boolean;
  animate: boolean;
  playing: boolean;
  playbackResumes: boolean;
  playbackPaused: boolean;
  revealed: boolean;
  handingOff: boolean;
  pinned: boolean;
  branchable: boolean;
  canAnswer: boolean;
  shared: MessageRowShared;
}

const ChatRowBody = memo(function ChatRowBody({
  message,
  highlight,
  day,
  unreadLine,
  turn,
  onOpenTurn,
  branchDivider,
  source,
  questionForm,
  upload,
  outbox,
  selecting,
  arriving,
  animate,
  playing,
  playbackResumes,
  playbackPaused,
  revealed,
  handingOff,
  pinned,
  branchable,
  canAnswer,
  shared,
}: ChatRowBodyProps) {
  const timeReveal = useContext(ChatTimeRevealContext);
  // The turn's summary line fades in when it joins a live row, never when the row opens with it.
  const [turnWasThere] = useState(() => Boolean(turn) && !arriving);
  const turnId = turn?.turnId;
  const openTurn = useMemo(() => (onOpenTurn && turnId ? () => onOpenTurn(turnId) : undefined), [onOpenTurn, turnId]);
  const messageRow =
    message.kind === "thinking" ? null : (
      <MessageRow
        message={message}
        source={source}
        questionForm={questionForm}
        upload={upload}
        outbox={outbox}
        selecting={selecting}
        arriving={arriving}
        animate={animate}
        playing={playing}
        playbackResumes={playbackResumes}
        playbackPaused={playbackPaused}
        revealed={revealed}
        handingOff={handingOff}
        pinned={pinned}
        branchable={branchable}
        canAnswer={canAnswer}
        shared={shared}
      />
    );
  return (
    <Animated.View style={ROW_STYLE}>
      {highlight ? <FocusHighlight rowId={message.id} color={highlight.color} shown={highlight.shown} /> : null}
      {day ? (
        <Typography.Paragraph type="body-xs" align="center" className="pb-3 pt-1 text-muted">
          {day}
        </Typography.Paragraph>
      ) : null}
      {unreadLine ? <UnreadLineRow rowId={message.id} color={unreadLine.color} animated={unreadLine.animated} /> : null}
      {turn ? (
        <ChatTurnStepsRow summary={turn} muted={shared.themeMuted} onPress={openTurn} fade={!turnWasThere} />
      ) : null}
      {message.kind === "message" && timeReveal ? (
        <MessageWithTime createdAt={message.createdAt} reveal={timeReveal.offset}>
          {messageRow}
        </MessageWithTime>
      ) : (
        messageRow
      )}
      {branchDivider ? (
        <BranchDividerRow label={branchDivider.label} onOpen={branchDivider.onOpen} muted={shared.muted} />
      ) : null}
    </Animated.View>
  );
});

function ChatRow({ item, index }: { item: VisibleMessage; index: number }) {
  const row = useContext(RowContext);
  const receipt = useContext(DuetReceiptContext);
  if (!row) return null;
  const latest = row.rows[index];
  const message = latest?.id === item.id ? latest : item;
  const arriving = row.arrivals.has(message.id);
  const revealed = row.revealedIds.has(message.id);
  const body = (
    <ChatRowBody
      message={message}
      highlight={message.id === row.highlightedRowId ? row.highlight : null}
      day={row.dayLabels.get(message.id)}
      unreadLine={message.id === row.unreadLineRowId ? row.unreadLine : null}
      turn={row.turnSummaries?.get(message.id)}
      onOpenTurn={row.onOpenTurn}
      branchDivider={row.branchDivider?.rowId === message.id ? row.branchDivider : null}
      source={
        message.kind === "message" && message.replyToMessageId
          ? row.messagesById.get(message.replyToMessageId)
          : undefined
      }
      questionForm={message.id === row.promptController?.messageId ? row.promptController : undefined}
      upload={row.upload?.messageId === message.id ? row.upload : undefined}
      outbox={row.outboxStatuses?.get(message.id)}
      selecting={message.id === row.selectingMessageId}
      arriving={arriving}
      animate={row.animationActive && (arriving || revealed)}
      playing={arriving && row.playbackActive}
      playbackResumes={revealed && row.playbackResumes}
      playbackPaused={revealed && row.playbackPaused}
      revealed={revealed}
      handingOff={row.handoffIds.has(message.id)}
      pinned={row.pinnedIds.has(message.id)}
      branchable={row.branchPoints.has(message.id)}
      canAnswer={(message.kind === "question" && row.canSend) || message.id === row.keepWorkingRowId}
      shared={row.shared}
    />
  );
  if (receipt?.messageId !== message.id) return body;
  // The lab's read mark sits under the last sent message, outside its row body so that never remounts.
  return (
    <>
      {body}
      <DuetReadReceipt receipt={receipt} />
    </>
  );
}

function renderRow({ item, index }: { item: VisibleMessage; index: number }) {
  return <ChatRow item={item} index={index} />;
}

function sameRowStructure(
  previous: readonly VisibleMessage[],
  next: readonly VisibleMessage[],
  type: (message: VisibleMessage) => string,
): boolean {
  if (previous.length !== next.length) return false;
  for (let index = 0; index < next.length; index += 1) {
    const before = previous[index];
    const after = next[index];
    if (before === after) continue;
    if (!before || !after || before.id !== after.id || type(before) !== type(after)) return false;
  }
  return true;
}

function useKeptValue<T>(value: T, same: (kept: T, next: T) => boolean): T {
  const [kept, setKept] = useState(value);
  if (kept === value || same(kept, value)) return kept;
  setKept(value);
  return value;
}

function onlyAttachmentNamed(attachments: readonly AttachmentSummary[], name: string) {
  const matches = new Map(
    attachments
      .filter((attachment) => attachment.name === name)
      .map((attachment) => [attachment.id, attachment] as const),
  );
  return matches.size === 1 ? matches.values().next().value : undefined;
}

function useLatest<T>(value: T) {
  const latest = useRef(value);
  useLayoutEffect(() => {
    latest.current = value;
  });
  return latest;
}

function useListRows(rows: VisibleMessage[], type: (message: VisibleMessage) => string): VisibleMessage[] {
  return useKeptValue(rows, (kept, next) => sameRowStructure(kept, next, type));
}

function sameRowAgents(kept: readonly MobileAgent[], next: readonly MobileAgent[]): boolean {
  return (
    kept.length === next.length &&
    next.every((agent, index) => {
      const before = kept[index];
      return (
        before !== undefined &&
        before.id === agent.id &&
        before.serverId === agent.serverId &&
        before.name === agent.name &&
        before.avatarSeed === agent.avatarSeed &&
        before.avatarHue === agent.avatarHue &&
        before.avatarColor === agent.avatarColor
      );
    })
  );
}

const ListHeaderContext = createContext<ReactNode>(null);
// A thinking row's room: its avatar (36pt) and the row's padding (py-2).
const THINKING_ROW_ROOM = 36 + 16;
// The last measured thinking row room for each font scale, since the row's text grows with it.
const keptThinkingRoom = new Map<number, number>();

const ROOM_FOLD = { duration: CHAT_MOTION.replyAppear, easing: CHAT_EASE_OUT, reduceMotion: ReduceMotion.System };

// The room of a row that left at once, folding away.
function FoldingRoom({ height }: { height: number }) {
  const room = useSharedValue(height);
  useEffect(() => {
    room.set(withTiming(0, ROOM_FOLD));
  }, [room]);
  const style = useAnimatedStyle(() => ({ height: room.get() }));
  return <Animated.View pointerEvents="none" style={style} />;
}

const ListFooterContext = createContext<ReactNode>(null);

function ChatListHeader() {
  return useContext(ListHeaderContext);
}

function ChatListFooter() {
  return useContext(ListFooterContext);
}

const LIST_HEADER = <ChatListHeader />;
const LIST_FOOTER = <ChatListFooter />;
const LIST_STYLE = { flex: 1 } as const;

function messageCopyText(message: ChatBubbleMessage): string {
  const attachmentNames = new Map((message.attachments ?? []).map((attachment) => [attachment.id, attachment.name]));
  return expandAttachmentReferences(expandChatTagReferences(message.body), (reference) =>
    attachmentNames.get(reference.attachmentId),
  ).trim();
}

function replyStopped(status: ChatBubbleMessage["status"]): boolean {
  return status === "failed" || status === "interrupted";
}

function offersKeepWorking(message: ChatMessage): boolean {
  if (message.kind === "plan-stopped") return true;
  return message.kind === "message" && message.author === "agent" && replyStopped(message.status);
}

function TurnFailure({
  reason,
  link,
  retry,
  serverId,
  agentId,
}: {
  reason: string | undefined;
  link: string | undefined;
  retry: TurnRetryOffer | undefined;
  serverId: string;
  agentId: string | undefined;
}) {
  const { t, errorMessage } = useText();
  const text = errorMessage(reason, t("mobile.chat.failure.fallback"));
  const notice = (
    <ChatAgentNotice
      icon={CircleX}
      tone="danger"
      text={text}
      accessibilityLabel={`${t("mobile.chat.failure.title")}. ${text}`}
      alert
      action={link ? { label: t("mobile.chat.failure.verifyAccount"), onPress: () => openMessageLink(link) } : null}
    />
  );
  if (!retry || !agentId) return notice;
  return (
    <View className="items-end gap-2 self-end">
      {notice}
      <TurnRetryActions offer={retry} serverId={serverId} agentId={agentId} />
    </View>
  );
}

function TurnRetryActions({ offer, serverId, agentId }: { offer: TurnRetryOffer; serverId: string; agentId: string }) {
  const { t, errorMessage } = useText();
  const { theme } = useUniwind();
  const canRetry = useMobileWorkspaceSelector((workspace) => workspace.canRetryTurn(serverId));
  const picksModel = useMobileWorkspaceSelector((workspace) => workspace.canRetryTurnOnModel(serverId));
  const retryTurn = useMobileWorkspaceSelector((workspace) => workspace.retryTurn);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  if (!canRetry) return null;
  const models = picksModel ? offer.models : [];
  const modelName = (choice: AgentModelChoice) =>
    t("mobile.agent.backupModels.withProvider", { model: choice.model, provider: agentProviderName(choice.provider) });
  const start = (model?: AgentModelChoice) => {
    if (retrying) return;
    void haptics.selection();
    setRetrying(true);
    setRetryError(null);
    retryTurn(serverId, { agentId, turnId: offer.turnId, ...(model ? { model } : {}) })
      .catch((error: unknown) => {
        void haptics.notification("error");
        setRetryError(errorMessage(error, t("mobile.chat.failure.retryFailed")));
      })
      .finally(() => setRetrying(false));
  };
  return (
    <View className="items-end gap-1.5">
      <View className="flex-row items-center gap-2">
        {models.length > 0 ? (
          <MenuView
            colorScheme={theme === "dark" ? "dark" : "light"}
            actions={models.map((model, index) => ({ id: String(index), title: modelName(model) }))}
            onPressAction={({ nativeEvent }) => {
              const model = models[Number(nativeEvent.event)];
              if (model) start(model);
            }}
          >
            <View
              accessible
              accessibilityRole="button"
              accessibilityState={{ disabled: retrying }}
              className="min-h-9 justify-center rounded-full bg-default px-3.5"
            >
              <Typography.Paragraph type="body-sm" weight="semibold" className="text-default-foreground">
                {t("mobile.chat.failure.retryOn")}
              </Typography.Paragraph>
            </View>
          </MenuView>
        ) : null}
        <Button size="sm" variant="tertiary" className="rounded-full" isDisabled={retrying} onPress={() => start()}>
          {retrying ? <Spinner size="sm" /> : null}
          <Button.Label className="font-sans font-semibold">{t("common.retry")}</Button.Label>
        </Button>
      </View>
      {retryError ? (
        <Typography.Paragraph
          type="body-xs"
          accessibilityRole="alert"
          numberOfLines={4}
          className="px-1 text-danger-text"
        >
          {retryError}
        </Typography.Paragraph>
      ) : null}
    </View>
  );
}

function PlanStoppedNotice({ text, onKeepWorking }: { text: string; onKeepWorking: (() => void) | undefined }) {
  const { t, sourceText } = useText();
  return (
    <ChatAgentNotice
      icon={CirclePause}
      tone="muted"
      text={sourceText(text)}
      action={onKeepWorking ? { label: t("mobile.chat.keepWorking"), onPress: onKeepWorking } : null}
    />
  );
}

function ReplyStoppedNotice({ onKeepWorking }: { onKeepWorking: (() => void) | undefined }) {
  const { t } = useText();
  return (
    <ChatAgentNotice
      icon={CirclePause}
      tone="muted"
      text={t("mobile.chat.replyStopped")}
      action={onKeepWorking ? { label: t("mobile.chat.keepWorking"), onPress: onKeepWorking } : null}
    />
  );
}

function NoAnswerNotice({ text }: { text: string }) {
  const { sourceText } = useText();
  return <ChatAgentNotice icon={MessageCircleX} tone="muted" text={sourceText(text)} />;
}

const SCREEN_MOTION = new Set(["atLatest", "userScrolled"]);

function sameValues<T extends Omit<ChatMessageListProps, "motion"> | ChatMotion>(
  a: T,
  b: T,
  ignored?: ReadonlySet<string>,
): boolean {
  const before = new Map<string, unknown>(Object.entries(a));
  const after = Object.entries(b);
  return (
    after.length === before.size &&
    after.every(([key, value]) => ignored?.has(key) || (before.has(key) && Object.is(before.get(key), value)))
  );
}

function sameListProps(previous: ChatMessageListProps, next: ChatMessageListProps): boolean {
  const { motion: previousMotion, ...previousRest } = previous;
  const { motion: nextMotion, ...nextRest } = next;
  return sameValues(previousRest, nextRest) && sameValues(previousMotion, nextMotion, SCREEN_MOTION);
}

const NO_APPROVALS: readonly PendingApproval[] = [];
const NO_BROWSER_REQUESTS: readonly BrowserTakeoverRequest[] = [];
const NO_IDS: ReadonlySet<string> = new Set();
// A waiting row gives its room back after this long even if its reply was never measured.
const SETTLE_TIMEOUT_MS = WAITING_OUT_MS - WAITING_HANDOFF_MS;
const NO_CHANNELS: readonly { id: string; name: string }[] = [];

export const ChatMessageList = memo(function ChatMessageList({
  bubbleSurface,
  upload,
  outboxStatuses,
  target,
  accessibilityHidden = false,
  activity,
  activities,
  agents,
  motion,
  sendGhost,
  composerEdge,
  sending,
  awaitingTurn,
  keyboardOffset,
  canSend,
  online,
  appActive,
  activeTurnId,
  turnSummaries,
  onOpenTurn,
  onOpenSubagents,
  onOpenMemoryChanges,
  onKeepWorking,
  questionForm,
  onSelectQuestion,
  selectableQuestionIds,
  activityAccessory,
  approvals = NO_APPROVALS,
  browserRequests = NO_BROWSER_REQUESTS,
  serverName = "",
  onRespondApproval,
  readsWholeApprovals = false,
  onLoadWholeApproval,
  foreground,
  historyState,
  catchingUp = false,
  messages: liveMessages,
  messageAliases,
  referenceMessages,
  hasOlder,
  olderCursor,
  olderLoading,
  olderError,
  onLoadOlder,
  muted,
  showStarter,
  topInset,
  onRetryHistory,
  onReply,
  onBranch,
  onDeleteMessage,
  deletesAnyMessage = false,
  onMarkUnread,
  markUnreadMessageIds,
  onTogglePin,
  pinnedMessageIds = NO_IDS,
  unreadLineMessageIds = null,
  sendChannels = NO_CHANNELS,
  onSendToChannel,
  branchPoints = NO_IDS,
  branchDivider = null,
  onOpenBranchSource,
  onReact,
  selectingMessageId = null,
  onSelectText,
  onSelectionChange,
  onDismissSelection,
  focusMessageId = null,
  focusUnread = false,
  focusOffset = null,
  onFocusPlaced,
  placeKey = null,
  placeTail = null,
  swipeGesture,
  pullShift,
  pullGesture,
}: ChatMessageListProps) {
  const { t, format, sourceText } = useText();
  const isFocused = useIsFocused();
  const animateActivity = isFocused && online;
  const animateMessages = animateActivity && appActive;
  const watchesArrivals = animateMessages && historyState === "ready" && !catchingUp;
  const resumedFrom = useResumeWindow(appActive, catchingUp);
  const resuming = resumedFrom !== null;
  const conversationKey = JSON.stringify([target.serverId, target.kind, target.id, placeKey]);
  const messages = useMessagesHeldWhileAway(
    conversationKey,
    liveMessages,
    !appActive || !isFocused,
    watchesArrivals,
    motion.sendSettling || sending,
    catchingUp || !online,
  );
  const replyHaptics = useReplyHaptics(watchesArrivals);
  const timeOffset = useSharedValue(0);
  const [timesMounted, setTimesMounted] = useState(false);
  const timeReveal = useMemo<ChatTimeReveal>(
    () => ({ offset: timeOffset, mount: () => setTimesMounted(true) }),
    [timeOffset],
  );
  const agentsById = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents]);
  const rowAgents = useKeptValue(agents, sameRowAgents);
  const rowAgentsById = useMemo(() => new Map(rowAgents.map((agent) => [agent.id, agent])), [rowAgents]);
  const messagesById = useMemo(
    () => indexChatMessages(messages, messageAliases, referenceMessages),
    [messages, messageAliases, referenceMessages],
  );
  const [screenReaderEnabled, setScreenReaderEnabled] = useState(false);
  useEffect(() => stopReadAloud, []);
  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((enabled) => {
      if (active) setScreenReaderEnabled(enabled);
    });
    const subscription = AccessibilityInfo.addEventListener("screenReaderChanged", setScreenReaderEnabled);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  const announcedPromptId = useRef<string | null>(null);
  useEffect(() => {
    const promptId = questionForm?.messageId ?? null;
    if (!questionForm?.question || !promptId || announcedPromptId.current === promptId) return;
    announcedPromptId.current = promptId;
    AccessibilityInfo.announceForAccessibility(
      t("mobile.chat.question.inputRequired", { question: markdownInlinePlainText(questionForm.question.question) }),
    );
  }, [questionForm?.messageId, questionForm?.question, t]);
  const announcedApprovals = useRef(new Set<string>());
  useEffect(() => {
    for (const approval of approvals) {
      const key = String(approval.requestId);
      if (announcedApprovals.current.has(key)) continue;
      announcedApprovals.current.add(key);
      AccessibilityInfo.announceForAccessibility(
        t("mobile.chat.approval.inputRequired", {
          name: agentsById.get(approval.agentId)?.name ?? target.name,
          title: approvalTitle(approval, t),
        }),
      );
    }
  }, [approvals, agentsById, target.name, t]);
  const [themeForegroundColor, themeMutedColor] = useCSSVariable(["--openbot-text-primary", "--openbot-text-muted"]);
  const themeForeground = String(themeForegroundColor);
  const themeMuted = String(themeMutedColor);
  const reducedMotion = useReducedMotion();
  const textReveal = useMotionPreference("textReveal") && REPLY_TEXT_REVEAL;
  const replySession = useMemo(
    () => ({
      key: conversationKey,
      progress: new Map<string, number>(),
      revealed: new Set<string>(),
      keptOpen: new Map<string, boolean>(),
    }),
    [conversationKey],
  );
  const [revealedState, setRevealedState] = useState<{ session: typeof replySession; ids: ReadonlySet<string> }>({
    session: replySession,
    ids: NO_IDS,
  });
  const revealedIds = revealedState.session === replySession ? revealedState.ids : NO_IDS;
  const markRevealed = useCallback(
    (id: string) => {
      if (replySession.revealed.has(id)) return;
      replySession.revealed.add(id);
      setRevealedState({ session: replySession, ids: new Set(replySession.revealed) });
    },
    [replySession],
  );
  // Rows already there when the chat shows are history, not arrivals: one that mounts later, such as a
  // row above drawn after the reveal, must not rise from the composer.
  const { arriving: arrivals, entrances } = useMessageArrivals(
    replySession.key,
    messages,
    watchesArrivals && motion.historyVisible,
  );
  const messageColorMode = useMessageColor((state) => state.mode);
  const customMessageColor = useCustomMessageColor();
  const messageColorStyle = useMessageColor((state) => state.style);
  const backdropBubbleColor = useChatBackdrop((state) =>
    state.choice === "agent" ? state.agentPage?.bubbles?.yours : undefined,
  );
  const [themeSurface, controlFill] = useCSSVariable(["--openbot-bg-surface", "--openbot-bg-control"]);
  const seeThroughSetting = useMessageColor((state) => state.seeThrough);
  const backdropShown = useChatBackdropBase() !== null;
  const seeThrough = seeThroughSetting && backdropShown;
  const solidBubbleSurface = seeThrough ? undefined : bubbleSurface;
  const plainBubbleFill = seeThrough
    ? undefined
    : (mixColor(bubbleSurface, String(controlFill), PLAIN_BUBBLE_SHARE) ?? String(controlFill));
  const dark = useUniwind().theme === "dark";
  const solidBubbleColor =
    backdropBubbleColor ??
    (messageColorMode === "custom"
      ? customMessageColor
      : avatarHeadColor(
          target.kind === "agent" ? target.avatarSeed : target.id,
          target.kind === "agent" ? target.avatarHue : null,
          target.kind === "agent" ? target.avatarColor : null,
        ));
  const userBubbleColor =
    messageColorStyle === "tint" ? tintedMessageColor(solidBubbleColor, String(themeSurface), dark) : solidBubbleColor;
  const coloredMessages = messageColorMode === "custom" || (messageColorMode === "agent" && target.kind === "agent");
  const userForeground = readableOn(userBubbleColor);
  const appearance = useConnectionAppearance(!canSend);
  const red = Number.parseInt(userBubbleColor.slice(1, 3), 16);
  const green = Number.parseInt(userBubbleColor.slice(3, 5), 16);
  const blue = Number.parseInt(userBubbleColor.slice(5, 7), 16);
  const gray = red * 0.213 + green * 0.715 + blue * 0.072;
  const userBubbleStyle = useAnimatedStyle(() => {
    const { saturation } = appearance.get();
    const r = Math.round(gray + (red - gray) * saturation);
    const g = Math.round(gray + (green - gray) * saturation);
    const b = Math.round(gray + (blue - gray) * saturation);
    return { backgroundColor: `rgb(${r}, ${g}, ${b})` };
  });
  // A send's ghost takes the bubble colour from its first frame, before its row is drawn.
  const ghostFill = useMemo(() => {
    const style = coloredMessages
      ? userBubbleStyle
      : plainBubbleFill
        ? { backgroundColor: plainBubbleFill }
        : undefined;
    return { className: style ? "" : "bg-control/60", style };
  }, [coloredMessages, userBubbleStyle, plainBubbleFill]);
  const setGhostFill = sendGhost?.setFill;
  useLayoutEffect(() => setGhostFill?.(ghostFill), [setGhostFill, ghostFill]);

  const rowShown = useChatRowShown(turnSummaries);
  const listView = useMemo(
    () =>
      chatListView({
        messages,
        shown: rowShown,
        focusMessageId,
        focusUnread,
        unreadMessageIds: unreadLineMessageIds,
        branchRowId: branchDivider?.afterId,
        text: { t, format },
        hasOlder,
        viewableImage: isViewableImage,
      }),
    [
      messages,
      rowShown,
      unreadLineMessageIds,
      focusMessageId,
      focusUnread,
      branchDivider?.afterId,
      t,
      format,
      hasOlder,
    ],
  );
  const visibleMessages: VisibleMessage[] = listView.rows;
  const { dayLabels, images } = listView;
  const rows = visibleMessages;
  const tailIndex = rows.findLastIndex((message) => message.kind === "message" && message.author === "user");
  const focusIndex = !focusMessageId
    ? -1
    : focusUnread
      ? unreadLineMessageIds
        ? firstChatRowOf(rows, unreadLineMessageIds)
        : -1
      : chatRowIndex(rows, focusMessageId);
  const canLoadOlder = online && hasOlder && !olderLoading;
  const [placedFocus, setPlacedFocus] = useState<string | null>(null);
  const lastRoom = useRef(conversationKey);
  useLayoutEffect(() => {
    if (lastRoom.current === conversationKey) return;
    lastRoom.current = conversationKey;
    motion.resetRoom();
    setPlacedFocus(null);
  }, [conversationKey, motion.resetRoom]);
  useFoldScrollAnchor(motion.listRef, motion.getRevision);
  const focusId = historyState === "ready" && focusIndex >= 0 ? (rows[focusIndex]?.id ?? null) : null;
  const header = chatHeaderHeight(topInset);
  // An opening held for a row the list already has starts the list at that row, at the place the
  // row is shown from, instead of at the end. The list reads it when it mounts, and again for new
  // data, so it is offered only for the data it was chosen in.
  const [opening] = useState(() =>
    !motion.startsAtEnd && focusId !== null
      ? {
          rowId: focusId,
          dataKey: `${conversationKey}:${motion.latestGeneration}`,
          index: {
            index: focusIndex,
            viewOffset: (focusUnread ? null : focusOffset) ?? header + CHAT_FOCUS_GAP,
            viewPosition: 0,
          },
        }
      : null,
  );
  // Why the list did or didn't start at the held row, logged once per room when the row is first known.
  const openingLogged = useRef<string | null>(null);
  useEffect(() => {
    if (!focusMessageId || openingLogged.current === conversationKey) return;
    if (focusId === null && historyState !== "ready") return;
    openingLogged.current = conversationKey;
    diag("chat.openingPick", {
      byList: opening !== null,
      sameRow: opening !== null && opening.rowId === focusId,
      sameData: opening !== null && opening.dataKey === `${conversationKey}:${motion.latestGeneration}`,
      startsAtEnd: motion.startsAtEnd,
      history: historyState,
      unread: focusUnread,
      index: focusIndex,
      pickedIndex: opening?.index.index ?? null,
      rows: rows.length,
    });
  });
  const focusHandlers = useLatest({ openAt: motion.openAt, onFocusPlaced, focusOffset, focusId, conversationKey });
  const [highlightedRowId, setHighlightedRowId] = useState<string | null>(null);
  const [highlightShown] = useState(() => new Set<string>());
  const highlightColor = String(useCSSVariable("--openbot-accent"));
  useEffect(() => {
    if (focusUnread && motion.userScrolled && placedFocus === null) {
      focusHandlers.current.onFocusPlaced?.();
      return;
    }
    if (!focusId || !motion.listPlaced || placedFocus === focusId) return;
    setPlacedFocus(focusId);
    const offset = focusUnread ? null : focusHandlers.current.focusOffset;
    const placed = focusHandlers.current.onFocusPlaced;
    void focusHandlers.current
      .openAt(focusId, focusUnread, offset ?? undefined, opening?.rowId === focusId)
      .then((completed) => {
        if (focusHandlers.current.focusId !== focusId || focusHandlers.current.conversationKey !== conversationKey)
          return;
        if (completed && !focusUnread && offset === null) setHighlightedRowId(focusId);
        placed?.();
      });
  }, [
    conversationKey,
    focusId,
    focusUnread,
    motion.listPlaced,
    motion.userScrolled,
    placedFocus,
    focusHandlers,
    opening,
  ]);
  const unreadRowMissing = focusUnread && Boolean(focusMessageId) && historyState === "ready" && focusIndex < 0;
  const shownWithoutUnread = focusUnread && !online && !focusId && motion.historyVisible && placedFocus === null;
  useEffect(() => {
    if (unreadRowMissing || shownWithoutUnread) focusHandlers.current.onFocusPlaced?.();
  }, [unreadRowMissing, shownWithoutUnread, focusHandlers]);
  const screen = useWindowDimensions();
  const sharedValues = useMemo(
    () => ({ scrollOffset: motion.scrollOffset, isAtEnd: motion.atEnd }),
    [motion.scrollOffset, motion.atEnd],
  );
  const columnWidth = useColumnWidth();
  const insets = useSafeAreaInsets();
  const estimatedListSize = useMemo(
    () => ({ width: columnWidth, height: screen.height }),
    [columnWidth, screen.height],
  );
  const onListReady = motion.onListReady;
  const hasRows = rows.length > 0;
  const onReady = useCallback(() => onListReady(hasRows), [onListReady, hasRows]);
  const selectionArea = useRef<ViewInstance | null>(null);
  const actionHandlers = useLatest({
    onReply,
    onBranch,
    onReact,
    onDeleteMessage,
    onMarkUnread,
    markUnreadMessageIds,
    onTogglePin,
    onSendToChannel,
    onSelectText,
    onSelectionChange,
    onSelectQuestion,
  });
  const actions = useMemo<MessageRowShared["actions"]>(
    () => ({
      reply: (message) => actionHandlers.current.onReply?.(message),
      branch: (message) => actionHandlers.current.onBranch?.(message),
      selectQuestion: (messageId) => actionHandlers.current.onSelectQuestion?.(messageId),
      react: async (message, emoji) => actionHandlers.current.onReact?.(message, emoji),
      delete: async (message) => actionHandlers.current.onDeleteMessage?.(message),
      markUnread: (message) => actionHandlers.current.onMarkUnread?.(message),
      togglePin: async (message, pinned) => actionHandlers.current.onTogglePin?.(message, pinned),
      marksUnread: (message) => actionHandlers.current.markUnreadMessageIds?.has(message.id) ?? true,
      sendToChannel: (message, channelId) => actionHandlers.current.onSendToChannel?.(message, channelId),
      selectText: (message) => actionHandlers.current.onSelectText?.(message),
      selectionChange: (selected) => actionHandlers.current.onSelectionChange?.(selected),
      selectionArea: (view) => {
        selectionArea.current = view;
      },
    }),
    [actionHandlers],
  );
  const touchStart = useRef<{ x: number; y: number; time: number } | null>(null);
  const dismissSelection = useLatest(onDismissSelection);
  const onTouchStart = ({ nativeEvent }: GestureResponderEvent) => {
    touchStart.current = { x: nativeEvent.pageX, y: nativeEvent.pageY, time: nativeEvent.timestamp };
  };
  const onTouchEnd = ({ nativeEvent }: GestureResponderEvent) => {
    const start = touchStart.current;
    touchStart.current = null;
    const area = selectionArea.current;
    if (!start || !area || !dismissSelection.current) return;
    const moved = Math.hypot(nativeEvent.pageX - start.x, nativeEvent.pageY - start.y);
    if (moved > TAP_SLOP || nativeEvent.timestamp - start.time > TAP_DURATION_MS) return;
    const { pageX, pageY } = nativeEvent;
    area.measureInWindow((x, y, width, height) => {
      const inside =
        pageX >= x - HANDLE_MARGIN &&
        pageX <= x + width + HANDLE_MARGIN &&
        pageY >= y - HANDLE_MARGIN &&
        pageY <= y + height + HANDLE_MARGIN;
      if (!inside) dismissSelection.current?.();
    });
  };
  const animationActive = animateMessages;
  const playbackShown = isFocused && appActive;
  const canReply = Boolean(onReply);
  const canReact = Boolean(onReact);
  const canDelete = Boolean(onDeleteMessage);
  const canMarkUnread = Boolean(onMarkUnread);
  const canPin = Boolean(onTogglePin);
  const shownPinnedIds = onTogglePin ? pinnedMessageIds : NO_IDS;
  const shownSendChannels = onSendToChannel ? sendChannels : NO_CHANNELS;
  const canSelectText = Boolean(onSelectText);
  const canSelectQuestion = Boolean(onSelectQuestion);
  const shownBranchPoints = onBranch ? branchPoints : NO_IDS;
  const listWidth = columnWidth - insets.left - insets.right - LIST_PADDING * 2;
  const messageFiles = useMessageFileOpener(target.serverId);
  const latestMessages = useLatest(messages);
  const turnAttachments = useCallback(
    (turnId: string, speakerId: string | undefined) =>
      latestMessages.current.flatMap((row) =>
        row.kind === "message" && row.author === "agent" && row.turnId === turnId && row.speaker?.id === speakerId
          ? (row.attachments ?? [])
          : [],
      ),
    [latestMessages],
  );
  const chatAttachments = useCallback(
    () =>
      latestMessages.current.flatMap((row) =>
        row.kind === "message" && !isOutboxRowId(row.id) ? (row.attachments ?? []) : [],
      ),
    [latestMessages],
  );
  const remoteContent = useRemoteChatContent(target.serverId);
  const playbackActive =
    animationActive && (textReveal || (REPLY_SURFACE_MORPH && !reducedMotion)) && !screenReaderEnabled;
  const playbackResumes = playbackShown && textReveal && !screenReaderEnabled;
  const playbackPaused = !playbackShown && textReveal && !screenReaderEnabled;
  const shared = useMemo<MessageRowShared>(
    () => ({
      agents: rowAgents,
      agentsById: rowAgentsById,
      serverId: target.serverId,
      remoteContent,
      muted,
      themeMuted,
      foreground,
      userForeground,
      userBubbleStyle: coloredMessages ? userBubbleStyle : undefined,
      plainBubbleFill,
      solidBubbleSurface,
      attachmentTint: coloredMessages ? { color: userBubbleColor, foreground: userForeground } : undefined,
      bubbleTone: coloredMessages ? bubbleTone(userForeground) : undefined,
      screenReaderEnabled,
      replySession,
      markRevealed,
      replyHaptics,
      canReply,
      canReact,
      canDelete,
      deletesAny: deletesAnyMessage,
      canMarkUnread,
      canPin,
      sendChannels: shownSendChannels,
      canSelectText,
      canSelectQuestion,
      selectableQuestionIds,
      listWidth,
      fileAgentId: target.kind === "agent" ? target.id : undefined,
      turnAttachments,
      chatAttachments,
      openSubagents: onOpenSubagents,
      openMemoryChanges: onOpenMemoryChanges,
      keepWorking: onKeepWorking,
      openFile: messageFiles.open,
      actions,
    }),
    [
      rowAgents,
      rowAgentsById,
      target.kind,
      target.serverId,
      remoteContent,
      muted,
      themeMuted,
      foreground,
      userForeground,
      userBubbleStyle,
      userBubbleColor,
      coloredMessages,
      plainBubbleFill,
      solidBubbleSurface,
      screenReaderEnabled,
      replySession,
      markRevealed,
      replyHaptics,
      canReply,
      canReact,
      canDelete,
      deletesAnyMessage,
      canMarkUnread,
      canPin,
      shownSendChannels,
      canSelectText,
      canSelectQuestion,
      selectableQuestionIds,
      listWidth,
      target.id,
      turnAttachments,
      chatAttachments,
      onOpenSubagents,
      onOpenMemoryChanges,
      onKeepWorking,
      messageFiles.open,
      actions,
    ],
  );
  const awaitingKey = playbackActive
    ? visibleMessages
        .filter((message) =>
          awaitingFirstWord(message, arrivals.has(message.id), revealedIds.has(message.id), replySession.progress),
        )
        .map((message) => message.id)
        .join("\n")
    : "";
  // A reply that shows its first word stays folded for a frame while its waiting row starts fading out
  // where it stands, so that row isn't pushed under the composer and the two never show together.
  const [handoff, setHandoff] = useState({ awaiting: awaitingKey, ids: NO_IDS });
  if (handoff.awaiting !== awaitingKey) {
    const still = new Set(awaitingKey.split("\n"));
    const answered = handoff.awaiting
      ? handoff.awaiting.split("\n").filter((id) => !still.has(id) && revealedIds.has(id))
      : [];
    setHandoff({ awaiting: awaitingKey, ids: answered.length ? new Set([...handoff.ids, ...answered]) : handoff.ids });
  }
  const handoffIds = handoff.ids;
  const replyUnfolds = motion.replyUnfolds;
  useLayoutEffect(() => {
    if (handoffIds.size) replyUnfolds();
  }, [handoffIds, replyUnfolds]);
  // Once a reply unfolds, its fading waiting row keeps its room until the list has measured the reply.
  // Giving the room back first would drop the rows by its height for a frame before the reply lifts
  // them again.
  const [settlingIds, setSettlingIds] = useState(NO_IDS);
  useEffect(() => {
    if (!handoffIds.size) return;
    const timer = setTimeout(() => {
      setHandoff((current) => (current.ids === handoffIds ? { ...current, ids: NO_IDS } : current));
      setSettlingIds((current) => new Set([...current, ...handoffIds]));
    }, WAITING_HANDOFF_MS);
    return () => clearTimeout(timer);
  }, [handoffIds]);
  useEffect(() => {
    if (!settlingIds.size) return;
    const timer = setTimeout(() => setSettlingIds(NO_IDS), SETTLE_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [settlingIds]);
  const historyVisible = motion.historyVisible;
  // A row starts at the height it had when last shown here, so its first measure moves nothing.
  const sizeScope = rowSizeScope(conversationKey, screen.width, screen.fontScale);
  const keptSize = useCallback((row: VisibleMessage) => keptRowSize(rowSizes, sizeScope, row.id), [sizeScope]);
  const measuredRows = useRef({ scope: sizeScope, ids: new Set<string>() });
  const remeasure = useRef(NO_REMEASURE);
  // Each row's last change in size, to tell a row that goes back and forth between two sizes.
  const lastResize = useRef(new Map<string, { from: number; to: number; at: number }>());
  const resizeLogged = useRef(new Map<string, number>());
  const remeasureTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (remeasureTimer.current) clearTimeout(remeasureTimer.current);
    },
    [],
  );
  const onItemSizeChanged = useCallback<NonNullable<LegendListProps<VisibleMessage>["onItemSizeChanged"]>>(
    ({ index, itemData, itemKey, previous, size }) => {
      if (historyVisible && previous === ESTIMATED_ROW_SIZE && Math.abs(size - previous) >= 40)
        diag("chat.rowEstimate", { index, kind: itemData.kind, previous, size });
      const now = Date.now();
      const last = lastResize.current.get(itemKey);
      if (last && now - last.at < ROW_FLIP_MS && last.to === previous && Math.abs(last.from - size) < 1)
        diag("chat.rowFlip", {
          index,
          kind: itemData.kind,
          from: Math.round(previous),
          to: Math.round(size),
          ms: now - last.at,
        });
      // A row that changes size after its first measure moves every row past it. A growing row logs
      // at most once a second, so a streaming reply doesn't flood the log; a shrink always logs.
      const logged = resizeLogged.current.get(itemKey) ?? 0;
      if (
        measuredRows.current.ids.has(itemKey) &&
        Math.abs(size - previous) >= ROW_RESIZE_REPORT &&
        (size < previous || now - logged >= ROW_RESIZE_GAP_MS)
      ) {
        resizeLogged.current.set(itemKey, now);
        diag("chat.rowResize", {
          index,
          kind: itemData.kind,
          key: itemKey.slice(-8),
          files: mediaCount(itemData),
          from: Math.round(previous),
          to: Math.round(size),
          offset: Math.round(motion.scrollOffset.get()),
        });
      }
      lastResize.current.set(itemKey, { from: previous, to: size, at: now });
      rememberRowSize(rowSizes, sizeScope, itemKey, size);
      saveRowSizesSoon();
      // Only a row's first measure is a remeasure: later changes are its content growing.
      if (measuredRows.current.scope !== sizeScope) measuredRows.current = { scope: sizeScope, ids: new Set() };
      if (!measuredRows.current.ids.has(itemKey)) {
        measuredRows.current.ids.add(itemKey);
        if (mediaCount(itemData) && Math.abs(size - previous) >= 1)
          diag("media.rowFirstMeasure", {
            key: itemKey.slice(-8),
            files: mediaCount(itemData),
            from: Math.round(previous),
            to: Math.round(size),
            offset: Math.round(motion.scrollOffset.get()),
          });
        remeasure.current = addRemeasure(remeasure.current, previous, size);
        if (remeasureTimer.current) clearTimeout(remeasureTimer.current);
        remeasureTimer.current = setTimeout(() => {
          remeasureTimer.current = null;
          if (remeasure.current.count) diag("chat.remeasure", remeasure.current);
          remeasure.current = NO_REMEASURE;
        }, REMEASURE_REPORT_MS);
      }
      setSettlingIds((current) => {
        if (!current.has(itemKey)) return current;
        const next = new Set(current);
        next.delete(itemKey);
        return next.size ? next : NO_IDS;
      });
    },
    [historyVisible, sizeScope, motion.scrollOffset],
  );
  const pendingReveal = awaitingKey !== "" || handoffIds.size > 0 || settlingIds.size > 0;
  const promptController = questionForm?.messageId ? questionForm : undefined;
  const openBranchSource = useLatest(onOpenBranchSource);
  const canOpenBranchSource = Boolean(onOpenBranchSource);
  const dividerRowId = useMemo(() => {
    const afterId = branchDivider?.afterId;
    if (!afterId) return null;
    return visibleMessages[chatRowHolding(visibleMessages, afterId)]?.id ?? null;
  }, [branchDivider?.afterId, visibleMessages]);
  const unreadLineColor = coloredMessages ? userBubbleColor : undefined;
  const [unreadLineAnimated] = useState(() => new Set<string>());
  const unreadLineRowId = useMemo(() => {
    if (!unreadLineMessageIds) return null;
    return visibleMessages[firstChatRowOf(visibleMessages, unreadLineMessageIds)]?.id ?? null;
  }, [unreadLineMessageIds, visibleMessages]);
  const rowBranchDivider = useMemo<RowContextValue["branchDivider"]>(
    () =>
      dividerRowId && branchDivider
        ? {
            rowId: dividerRowId,
            label: branchDivider.label,
            onOpen: canOpenBranchSource ? () => openBranchSource.current?.() : undefined,
          }
        : null,
    [dividerRowId, branchDivider, canOpenBranchSource, openBranchSource],
  );
  const [routineGroupsState] = useState<RoutineGroupsState>(() => ({
    collapse: useRoutineCollapsePreference.getState().enabled,
    groups: new Map(),
  }));
  const managesRoutines = useMobileWorkspaceSelector((current) => current.canManageEvents(target.serverId));
  const openRoutine = useMemo(
    () =>
      target.kind === "agent" && managesRoutines
        ? (routineId: string) =>
            router.push({
              pathname: "/agent-info/[agentId]/routine",
              params: { agentId: target.id, serverId: target.serverId, recordId: routineId },
            })
        : null,
    [target.kind, target.id, target.serverId, managesRoutines],
  );
  const canManageInstructions = useMobileWorkspaceSelector((current) =>
    current.canManageAgentInstructions(target.serverId),
  );
  const canManageProviders = useMobileWorkspaceSelector((current) => current.canManageProviders(target.serverId));
  const eventActions = useMemo<ChatEventActions>(() => {
    const openProvider = canManageProviders
      ? (provider: AgentProviderId) =>
          router.push({ pathname: "/server-settings/provider", params: { serverId: target.serverId, provider } })
      : null;
    if (target.kind !== "agent") return { openSkills: null, openInstructions: null, openProvider };
    const params = { agentId: target.id, serverId: target.serverId };
    return {
      openSkills: () => router.push({ pathname: "/agent-info/[agentId]/skills", params }),
      openInstructions: canManageInstructions
        ? () => router.push({ pathname: "/agent-info/[agentId]/instructions", params })
        : null,
      openProvider,
    };
  }, [target.kind, target.id, target.serverId, canManageInstructions, canManageProviders]);
  const routineRowType = useCallback(
    (message: VisibleMessage) => rowType(message, routineGroupsState),
    [routineGroupsState],
  );
  const listRows = useListRows(rows, routineRowType);
  const emptyReplyKey = playbackActive
    ? rows
        .slice(tailIndex + 1)
        .filter(
          (row) =>
            isBareReply(row) &&
            (handoffIds.has(row.id) ||
              awaitingFirstWord(row, arrivals.has(row.id), revealedIds.has(row.id), replySession.progress)) &&
            !dayLabels.has(row.id) &&
            !turnSummaries?.has(row.id) &&
            row.id !== unreadLineRowId &&
            row.id !== rowBranchDivider?.rowId &&
            row.id !== highlightedRowId,
        )
        .map((row) => row.id)
        .join("\n")
    : "";
  const emptyReplyCount = emptyReplyKey ? emptyReplyKey.split("\n").length : 0;
  const emptyReplySize = useMemo(() => {
    const ids = new Set(emptyReplyKey ? emptyReplyKey.split("\n") : []);
    return (row: VisibleMessage) => (ids.has(row.id) ? CHAT_ROW_GAP : undefined);
  }, [emptyReplyKey]);
  const unreadLine = useMemo(
    () => ({ color: unreadLineColor, animated: unreadLineAnimated }),
    [unreadLineColor, unreadLineAnimated],
  );
  const highlight = useMemo(() => ({ color: highlightColor, shown: highlightShown }), [highlightColor, highlightShown]);
  const lastMessage = messages.findLast(
    (message) =>
      message.kind !== "skill" && message.kind !== "site" && message.kind !== "notice" && message.kind !== "compaction",
  );
  const keepWorkingRowId =
    onKeepWorking &&
    canSend &&
    !activeTurnId &&
    !sending &&
    !awaitingTurn &&
    lastMessage &&
    offersKeepWorking(lastMessage)
      ? lastMessage.id
      : null;
  const rowContext = useMemo<RowContextValue>(
    () => ({
      shared,
      rows,
      canSend,
      keepWorkingRowId,
      pinnedIds: shownPinnedIds,
      branchPoints: shownBranchPoints,
      animationActive,
      playbackActive,
      playbackResumes,
      playbackPaused,
      arrivals,
      revealedIds,
      handoffIds,
      messagesById,
      promptController,
      upload,
      outboxStatuses,
      selectingMessageId,
      turnSummaries,
      onOpenTurn,
      dayLabels,
      branchDivider: rowBranchDivider,
      unreadLineRowId,
      unreadLine,
      highlightedRowId,
      highlight,
    }),
    [
      shared,
      rows,
      canSend,
      keepWorkingRowId,
      shownPinnedIds,
      shownBranchPoints,
      animationActive,
      playbackActive,
      playbackResumes,
      playbackPaused,
      arrivals,
      revealedIds,
      handoffIds,
      messagesById,
      promptController,
      upload,
      outboxStatuses,
      selectingMessageId,
      turnSummaries,
      onOpenTurn,
      dayLabels,
      rowBranchDivider,
      unreadLineRowId,
      unreadLine,
      highlightedRowId,
      highlight,
    ],
  );
  const showThinking = useThinkingDisplayPreference((state) => state.enabled);
  const tailUserIndex = messages.findLastIndex((message) => message.kind === "message" && message.author === "user");
  // The server takes a send a moment before the turn it starts shows. The waiting row stays through
  // that gap, instead of going and coming back with the list moving each time.
  const [sentGap, setSentGap] = useState(false);
  const [wasSending, setWasSending] = useState(sending);
  if (sending !== wasSending) {
    setWasSending(sending);
    setSentGap(!sending);
  }
  const tailUser = messages[tailUserIndex];
  const sendFailed = tailUser?.kind === "message" && tailUser.status === "failed";
  const turnShown = Boolean(activity || activeTurnId) || tailUserIndex < messages.length - 1 || sendFailed;
  useEffect(() => {
    if (sentGap && turnShown) setSentGap(false);
  }, [sentGap, turnShown]);
  useEffect(() => {
    if (!sentGap) return;
    const timer = setTimeout(() => setSentGap(false), SENT_GAP_MAX_MS);
    return () => clearTimeout(timer);
  }, [sentGap]);
  const sendTaken = sentGap && !sendFailed;
  const activitySpec = (activity?: MobileAgentActivity): ChatActivitySpec | null => {
    const latestThinking = messages.findLast(
      (message) => message.kind === "thinking" && message.turnId === (activity?.turnId ?? activeTurnId),
    );
    const turnId = activity?.turnId ?? activeTurnId;
    const replying = messages.some(
      (message) =>
        isStreamingReply(message) &&
        message.kind === "message" &&
        message.body.trim() &&
        (!activity?.agentId || !message.speaker || message.speaker.id === activity.agentId),
    );
    // Keep action requests visible. A normal reply takes over its own waiting row, which fades out
    // while the reply is handed its place and is hidden once the reply unfolds below it.
    const answered = (heldBy: readonly ReadonlySet<string>[]) =>
      activity?.phase !== "waiting" &&
      (!sending || replying) &&
      messages.some(
        (message, index) =>
          index > tailUserIndex &&
          message.kind === "message" &&
          message.author === "agent" &&
          !message.progress &&
          (!activity?.agentId || !message.speaker || message.speaker.id === activity.agentId) &&
          (!turnId || !message.turnId || message.turnId === turnId) &&
          message.body.trim() &&
          heldBy.every((ids) => !ids.has(message.id)) &&
          !awaitingFirstWord(
            message,
            playbackActive && arrivals.has(message.id),
            revealedIds.has(message.id),
            replySession.progress,
          ),
      );
    if (answered([handoffIds, settlingIds])) return null;
    const latestStep =
      showThinking && !replying && latestThinking?.kind === "thinking" ? latestThinking.steps.at(-1) : undefined;
    const thinkingDetail = latestStep && !latestStep.progress ? activityLine(latestStep.text) : null;
    const activityLabel =
      sending && !activity
        ? t("common.sending")
        : activity?.phase === "waiting"
          ? // The reason of the wait names it first. A channel has no active turn of its own.
            activity.reason === "question" ||
            messages.some(
              (message) =>
                message.kind === "question" &&
                !message.prompt.resolution &&
                message.turnId === (activity.turnId ?? activeTurnId),
            )
            ? t("mobile.chat.activity.waitingForAnswer")
            : activity.reason === "approval" ||
                approvals.some((approval) => approval.agentId === (activity.agentId ?? target.id))
              ? t("mobile.chat.activity.waitingForApproval")
              : activity.reason === "takeover" ||
                  browserRequests.some((request) => request.agentId === (activity.agentId ?? target.id))
                ? t("mobile.chat.activity.waitingForBrowser")
                : t("mobile.chat.activity.waitingOnDesktop")
          : thinkingDetail
            ? thinkingDetail
            : activity?.phase === "responding"
              ? t("mobile.chat.activity.responding")
              : activity?.detail
                ? activityLine(sourceText(activity.detail))
                : replying
                  ? t("mobile.chat.activity.responding")
                  : t("mobile.chat.activity.thinking");
    const activityAgent = activity?.agentId
      ? agentsById.get(activity.agentId)
      : target.kind === "agent"
        ? target
        : undefined;
    if (
      !(
        activity ||
        sending ||
        sendTaken ||
        awaitingTurn ||
        activeTurnId ||
        messages.some(isStreamingReply) ||
        pendingReveal
      )
    )
      return null;
    return {
      key: activity?.agentId ?? activityAgent?.id ?? target.id,
      turnId: turnId ?? undefined,
      label: activityLabel,
      accessibilityLabel: `${activityAgent?.name ?? target.name}: ${activityLabel}`,
      agent: activityAgent,
      step: activity?.phase === "working" ? activity.step : undefined,
      mood: animateActivity ? agentActivityMood(activity) : "idle",
      online,
      animateAvatar: animateActivity,
      onPress: onOpenTurn && turnId ? () => onOpenTurn(turnId) : undefined,
      shimmer: animateActivity && motion.historyVisible && !reducedMotion && activity?.phase !== "waiting",
      leaving: answered([]),
      gone: answered([handoffIds]),
    };
  };
  const openTaggedTab = useTaggedTabOpener(target.serverId);
  const replyPills = useReplyPills(target.id, conversationKey);
  const activityRows = (activities?.length ? activities : [activity]).flatMap((entry) => activitySpec(entry) ?? []);
  // A new activity row waits for the push of a send to nearly settle, then joins with a push of
  // its own. Rows already shown stay.
  const shownActivityKeys = useRef(new Set<string>());
  const thinkingHeld = motion.thinkingHeld;
  const visibleActivityRows = thinkingHeld
    ? activityRows.filter((spec) => shownActivityKeys.current.has(spec.key))
    : activityRows;
  const visibleActivityKey = visibleActivityRows.map((spec) => spec.key).join("\n");
  useLayoutEffect(() => {
    shownActivityKeys.current = new Set(visibleActivityKey ? visibleActivityKey.split("\n") : []);
  }, [visibleActivityKey]);
  const activityCount = activityRows.length;
  // A held row keeps its room in the list from the send on, as tall as the last one shown, so the send's
  // push ends where the row joins and the row takes the room without moving the list again.
  const [roomHeld, setRoomHeld] = useState(false);
  if (thinkingHeld && activityCount > visibleActivityRows.length && !roomHeld) setRoomHeld(true);
  if (!thinkingHeld && roomHeld) setRoomHeld(false);
  // Until this list has shown a thinking row, its room is the one last measured in any chat at this font scale, or the
  // avatar row's own height, so the first send's push already ends where the row joins.
  const duetWaiting = useContext(ChatMotionTuningContext).duetWaiting;
  const [thinkingRoom, setThinkingRoom] = useState(
    () => keptThinkingRoom.get(screen.fontScale) || (duetWaiting ? 0 : THINKING_ROW_ROOM),
  );
  const thinkingSpacer = roomHeld && thinkingRoom > 0 && visibleActivityRows.length === 0;
  const oneThinkingRow =
    visibleActivityRows.length === 1 && !visibleActivityRows[0]?.leaving && !visibleActivityRows[0]?.gone;
  // A row that goes away at once, without a reply taking it over (a stop, a send that changes its row),
  // gives its room back over a short fold, so the end of the list doesn't drop by the row in one frame.
  const [hadThinkingRow, setHadThinkingRow] = useState(false);
  const [foldedRoom, setFoldedRoom] = useState({ height: 0, serial: 0 });
  if (oneThinkingRow !== hadThinkingRow) {
    setHadThinkingRow(oneThinkingRow);
    if (!oneThinkingRow && visibleActivityRows.length === 0 && !thinkingSpacer && thinkingRoom > 0)
      setFoldedRoom((kept) => ({ height: thinkingRoom, serial: kept.serial + 1 }));
  }
  if (foldedRoom.height > 0 && (visibleActivityRows.length > 0 || thinkingSpacer))
    setFoldedRoom((kept) => ({ ...kept, height: 0 }));
  useEffect(
    () =>
      diag("chat.activityRows", {
        shown: visibleActivityKey ? visibleActivityKey.split("\n").length : 0,
        all: activityCount,
        held: thinkingHeld,
      }),
    [visibleActivityKey, activityCount, thinkingHeld],
  );

  const { listRef: startListRef, scrollOffset, dragging: fingerDown, momentum: gliding, moving: pushing } = motion;
  const canStartOlder = historyVisible && canLoadOlder && !olderError;
  const loadOlder = useLatest(() => {
    if (canStartOlder) onLoadOlder();
  });
  const prependFixing = useRef(false);
  const olderWait = useRef<number | null>(null);
  const startReached = useLatest(() => {
    if (!canStartOlder || olderWait.current !== null) return;
    const startedAt = performance.now();
    let offset = scrollOffset.get();
    let still = 0;
    let movingFrames = 0;
    const check = () => {
      const now = scrollOffset.get();
      const waits = olderLoadWaits({
        dragging: fingerDown.get(),
        gliding: gliding.get() || pushing.get(),
        fixing: prependFixing.current,
        travel: now - offset,
      });
      offset = now;
      if (waits && movingFrames === 0)
        diag("chat.olderDefer", {
          offset: Math.round(now),
          dragging: fingerDown.get(),
          gliding: gliding.get(),
          pushing: pushing.get(),
          fixing: prependFixing.current,
        });
      if (waits) movingFrames += 1;
      const step = olderLoadStep(still, performance.now() - startedAt, waits);
      if (step !== "load") {
        still = step;
        olderWait.current = requestAnimationFrame(check);
        return;
      }
      olderWait.current = null;
      const nearStart = startListRef.current?.getState().isNearStart ?? false;
      diag("chat.olderStart", {
        ms: Math.round(performance.now() - startedAt),
        frames: movingFrames,
        offset: Math.round(now),
        nearStart,
        run: nearStart,
      });
      if (nearStart) loadOlder.current();
    };
    olderWait.current = requestAnimationFrame(check);
  });
  useEffect(
    () => () => {
      if (olderWait.current !== null) cancelAnimationFrame(olderWait.current);
      olderWait.current = null;
    },
    [],
  );
  const onStartReached = useCallback(() => startReached.current(), [startReached]);
  useEffect(() => {
    if (historyVisible && online && startListRef.current?.getState().isNearStart) startReached.current();
  }, [historyVisible, online, startListRef, startReached]);
  useNearbyMarkdown(rows, listRows, historyVisible && isFocused && appActive, startListRef);
  const olderPageFrom = useRef<string | number | null>(null);
  useEffect(() => {
    if (olderLoading) {
      olderPageFrom.current ??= olderCursor;
      return;
    }
    const from = olderPageFrom.current;
    if (from === null || from === olderCursor) return;
    const frame = requestAnimationFrame(() => {
      olderPageFrom.current = null;
      if (startListRef.current?.getState().isNearStart) startReached.current();
    });
    return () => cancelAnimationFrame(frame);
  }, [olderLoading, olderCursor, startListRef, startReached]);
  const sizedFontScale = useRef(screen.fontScale);
  useLayoutEffect(() => {
    if (sizedFontScale.current === screen.fontScale) return;
    sizedFontScale.current = screen.fontScale;
    startListRef.current?.clearCaches({ mode: "sizes" });
  }, [screen.fontScale, startListRef]);
  const contentContainerStyle = useMemo(
    () => ({
      paddingLeft: insets.left + LIST_PADDING,
      paddingRight: insets.right + LIST_PADDING,
      paddingTop: header,
    }),
    [insets.left, insets.right, header],
  );
  const dataKey = `${conversationKey}:${motion.latestGeneration}`;
  const drawDistance = Math.max(
    Math.round(screen.height * (historyVisible || motion.drawWide ? DRAW_SCREENS : OPENING_DRAW_SCREENS)),
    motion.glideReach,
  );
  const {
    listRef,
    startsAtEnd: listStartsAtEnd,
    followsEnd,
    libraryEnd,
    insetHeight,
    liftFrozen,
    keyboardLiftBehavior,
    onContentSizeChange,
    onViewportLayout,
    onScrollBeginDrag: followScrollBegin,
    onScrollEndDrag: followScrollEnd,
  } = motion;
  const atBottom = motion.atBottom;
  // Only a place the person scrolled to is worth keeping, not where opening or a jump left the list.
  const dragged = useRef(false);
  // A fling is kept apart from dragged: reaching the end mid-fling clears dragged, and the follow
  // intent must still be read where the fling comes to rest.
  const flung = useRef(false);
  const placeMoved = useRef<string | null>(null);
  useEffect(() => {
    if (atBottom) {
      dragged.current = false;
      if (placeKey) rememberChatPlace(placeKey, null);
    }
  }, [placeKey, atBottom]);
  const onScrollBeginDrag = useCallback(() => {
    dragged.current = true;
    flung.current = false;
    placeMoved.current = placeKey;
    followScrollBegin();
  }, [followScrollBegin, placeKey]);
  const onScrollEndDrag = useCallback(
    (event: { nativeEvent: Pick<NativeScrollEvent, "contentOffset"> }) => {
      followScrollEnd(event);
      if (!placeKey || placeMoved.current !== placeKey) return;
      const state = listRef.current?.getState();
      if (!state || state.isAtEnd) {
        rememberChatPlace(placeKey, null);
        return;
      }
      // Keep the first message under the header so reopening this chat lands where it was left.
      const top = state.scroll + header;
      for (let index = Math.max(0, state.start); index < listRows.length; index += 1) {
        const row = listRows[index];
        if (row?.kind !== "message") continue;
        const anchor = listRef.current?.anchorVisibleContent({ key: row.id, hold: false });
        const position = anchor ? state.scroll - anchor.offset : state.positionAtIndex(index) + header;
        if (position > state.scroll + state.scrollLength) break;
        const size = state.sizeAtIndex(index);
        if (!(size > 0) || position + size <= top) continue;
        rememberChatPlace(placeKey, {
          messageId: row.id,
          offset: position - state.scroll,
          savedAt: Date.now(),
          lastMessageId: placeTail,
        });
        return;
      }
    },
    [followScrollEnd, placeKey, placeTail, listRef, header, listRows],
  );
  // A programmatic scroll may also emit momentum-end. Only a drag may change follow intent.
  const onMomentumBegin = useCallback(() => {
    flung.current = dragged.current;
    if (flung.current) motion.beginMomentum();
  }, [motion.beginMomentum]);
  const onMomentumEnd = useCallback(
    (event: { nativeEvent: NativeScrollEvent }) => {
      motion.endMomentum();
      if (!flung.current) return;
      flung.current = false;
      dragged.current = false;
      onScrollEndDrag(event);
    },
    [onScrollEndDrag, motion.endMomentum],
  );
  const followArrival = motion.followArrival;
  const retryArrival = motion.retryArrival;
  const guardReading = motion.guardReading;
  const firstRowId = useLatest(listRows[0]?.id);
  // What the list was told during its last data change, kept for the chat.prepend line. It asks
  // once for each row in view, then again until one may be its anchor.
  const restoreAsk = useRef<{
    asked: number;
    restore: boolean;
    start: number | null;
    end: number | null;
    scroll: number | null;
  }>(NO_RESTORE_ASK);
  const keepPosition = useMemo(
    () => ({
      data: true,
      size: !followsEnd,
      shouldRestorePosition: () => {
        const first = firstRowId.current;
        const state = listRef.current?.getState();
        const restore = !state || !first || state.start > 0 || state.indexByKey(first) !== undefined;
        restoreAsk.current = {
          asked: restoreAsk.current.asked + 1,
          restore,
          start: state?.start ?? null,
          end: state?.end ?? null,
          scroll: state ? Math.round(state.scroll) : null,
        };
        return restore;
      },
    }),
    [firstRowId, listRef, followsEnd],
  );
  useEffect(() => {
    if (historyVisible) diag("chat.sizeKeep", { on: !followsEnd });
  }, [followsEnd, historyVisible]);
  // Diagnostic: history put above the rows. The list has answered the data change by the time this
  // runs, so the line says what it decided, and chat.prependSettled says whether the offset then
  // moved with the added height.
  const placeDiag = motion.placeDiag;
  const rowsBefore = useRef(listRows);
  const prependMark = useRef<{ offset: number; content: number; at: number } | null>(null);
  useLayoutEffect(() => {
    const before = rowsBefore.current;
    rowsBefore.current = listRows;
    const ask = restoreAsk.current;
    restoreAsk.current = NO_RESTORE_ASK;
    const above = before === listRows ? null : rowsPutAbove(before, listRows);
    if (!above) return;
    const place = placeDiag();
    const state = listRef.current?.getState();
    prependMark.current = { offset: place.offset, content: place.content, at: Date.now() };
    diag("chat.prepend", {
      before: before.length,
      after: listRows.length,
      ...above,
      ...place,
      asked: ask.asked,
      restore: ask.restore,
      askStart: ask.start,
      askEnd: ask.end,
      askScroll: ask.scroll,
      libScroll: state ? Math.round(state.scroll) : null,
      libContent: state ? Math.round(state.contentLength) : null,
      libFollow: state?.isFollowingEnd ?? null,
      libNearEnd: state?.isWithinMaintainScrollAtEndThreshold ?? null,
    });
  }, [listRows, placeDiag, listRef]);
  const onListContentSize = useCallback(
    (width: number, height: number) => {
      onContentSizeChange(width, height);
      const mark = prependMark.current;
      if (!mark) return;
      const grew = Math.round(height) - mark.content;
      const waited = Date.now() - mark.at;
      // A size change that isn't the added rows yet is passed over, for a second at most.
      if (prependAnswer(grew, 0) === "none" && waited < PREPEND_SETTLE_MS) return;
      prependMark.current = null;
      // Read a frame later, when the scroll event of a corrected offset has come in.
      requestAnimationFrame(() => {
        const place = placeDiag();
        const moved = place.offset - mark.offset;
        const state = listRef.current?.getState();
        const answer = prependAnswer(grew, moved);
        const refix = prependRefix(answer, place.offset, grew, fingerDown.get() || pushing.get());
        diag("chat.prependSettled", {
          answer,
          grew,
          moved,
          waited,
          refix,
          ...place,
          content: Math.round(height),
          libScroll: state ? Math.round(state.scroll) : null,
        });
        if (refix === null) return;
        prependFixing.current = true;
        const before = Math.round(scrollOffset.get());
        listRef.current?.scrollToOffset({ offset: refix, animated: false });
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            prependFixing.current = false;
            diag("chat.prependRefix", { grew, before, target: refix, after: Math.round(scrollOffset.get()) });
          }),
        );
      });
    },
    [onContentSizeChange, placeDiag, listRef, fingerDown, pushing, scrollOffset],
  );
  const lastRowId = useRef<string | null>(null);
  const batchStartId = useRef<string | null>(null);
  useLayoutEffect(() => {
    const previousId = lastRowId.current;
    lastRowId.current = rows.at(-1)?.id ?? null;
    const isReply = (row: VisibleMessage) => row.kind === "message" && row.author === "agent";
    const lastUser = rows.findLastIndex((row) => row.kind === "message" && row.author === "user");
    const runStart = rows.findIndex((row, index) => index > lastUser && isReply(row));
    // A reply that grows in place adds no row, so the list is also told where this run of replies
    // starts: it stops there once the run is taller than the room. Replies caught up on return have
    // no such place: the person may have read them elsewhere, so they are followed to the end.
    const guard: string[] = [];
    let lead: string | null = null;
    if (READING_STOPS && watchesArrivals && !followsEnd && resumedFrom === null) {
      if (unreadLineRowId && rows.findIndex((row) => row.id === unreadLineRowId) > lastUser)
        guard.push(unreadLineRowId);
      const batchStart = batchStartId.current ? rows.findIndex((row) => row.id === batchStartId.current) : -1;
      const start = batchStart > lastUser && batchStart > runStart ? batchStart : runStart;
      const run = start >= 0 ? rows[start] : undefined;
      if (run && (PROTECT_SINGLE_LONG_REPLY || rows.slice(start + 1).some(isReply))) guard.push(run.id);
      if (start >= 0 && start === lastUser + 1) lead = rows[lastUser]?.id ?? null;
    }
    guardReading(guard, lead);
    if (!previousId || !watchesArrivals || !historyVisible || followsEnd) return;
    const previousIndex = rows.findLastIndex((row) => row.id === previousId);
    const firstNew = previousIndex >= 0 ? rows[previousIndex + 1] : undefined;
    if (!firstNew) {
      // Rows replaced in place may leave the height as it was, and no layout tells the list. An
      // arrival still waiting for its first row looks for it once more now.
      retryArrival();
      return;
    }
    const newLine =
      unreadLineRowId && rows.findIndex((row) => row.id === unreadLineRowId) > previousIndex ? unreadLineRowId : null;
    const arrived = rows.slice(previousIndex + 1).filter(isReply);
    const readFrom = READING_STOPS
      ? arrivalReadFrom(
          newLine,
          arrived.map((row) => row.id),
          PROTECT_SINGLE_LONG_REPLY,
        )
      : [];
    if (arrived[0]) batchStartId.current = arrived[0].id;
    diag("chat.arrivalBatch", {
      rows: rows.length - previousIndex - 1,
      replies: arrived.length,
      newLine: newLine !== null,
      shownBefore: arrived.length > 0 && runStart >= 0 && runStart <= previousIndex,
      candidates: readFrom.length,
      resuming,
    });
    // Replies caught up on return are followed to the end even when the list was read from higher
    // up. A list touched since the app went away stays where the person put it.
    followArrival(firstNew.id, readFrom, resumedFrom);
  }, [
    rows,
    watchesArrivals,
    historyVisible,
    followsEnd,
    followArrival,
    retryArrival,
    guardReading,
    unreadLineRowId,
    resuming,
    resumedFrom,
  ]);
  const list = useMemo(
    () => (
      <KeyboardAwareLegendList
        ref={listRef}
        data={listRows}
        dataKey={dataKey}
        keyExtractor={rowKey}
        getItemType={routineRowType}
        getFixedItemSize={emptyReplySize}
        getEstimatedItemSize={keptSize}
        onItemSizeChanged={onItemSizeChanged}
        renderItem={renderRow}
        recycleItems={false}
        estimatedItemSize={ESTIMATED_ROW_SIZE}
        estimatedListSize={estimatedListSize}
        drawDistance={drawDistance}
        experimental_adaptiveRender={ADAPTIVE_RENDER}
        experimental_hideItemsUntilMeasured
        initialScrollAtEnd={listStartsAtEnd}
        initialScrollIndex={!listStartsAtEnd && opening?.dataKey === dataKey ? opening.index : undefined}
        refScrollView={motion.scrollViewRef}
        decelerationRate="normal"
        maintainVisibleContentPosition={keepPosition}
        maintainScrollAtEnd={libraryEnd ? FOLLOW_END : motion.libraryFrame ? FOLLOW_FRAME : false}
        sharedValues={sharedValues}
        contentInsetEndAdjustment={insetHeight}
        freeze={liftFrozen}
        keyboardOffset={keyboardOffset}
        keyboardLiftBehavior={keyboardLiftBehavior}
        applyWorkaroundForContentInsetHitTestBug
        automaticallyAdjustKeyboardInsets={false}
        onReady={onReady}
        onStartReached={onStartReached}
        onStartReachedThreshold={0.5}
        style={LIST_STYLE}
        contentContainerStyle={contentContainerStyle}
        contentInsetAdjustmentBehavior="never"
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        alwaysBounceVertical
        onContentSizeChange={onListContentSize}
        onLayout={onViewportLayout}
        onScrollBeginDrag={onScrollBeginDrag}
        onScrollEndDrag={onScrollEndDrag}
        onMomentumScrollBegin={onMomentumBegin}
        onMomentumScrollEnd={onMomentumEnd}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={LIST_HEADER}
        ListFooterComponent={LIST_FOOTER}
      />
    ),
    [
      listRef,
      listRows,
      keepPosition,
      dataKey,
      routineRowType,
      emptyReplySize,
      keptSize,
      onItemSizeChanged,
      estimatedListSize,
      drawDistance,
      listStartsAtEnd,
      opening,
      motion.scrollViewRef,
      libraryEnd,
      motion.libraryFrame,
      sharedValues,
      insetHeight,
      liftFrozen,
      keyboardOffset,
      keyboardLiftBehavior,
      onReady,
      onStartReached,
      contentContainerStyle,
      onListContentSize,
      onViewportLayout,
      onScrollBeginDrag,
      onScrollEndDrag,
      onMomentumBegin,
      onMomentumEnd,
    ],
  );
  const listHeader = (
    <>
      {/* Rows are placed on screen against this marker; see list-frame. */}
      {composerEdge ? <Animated.View ref={composerEdge.list.topRef} collapsable={false} /> : null}
      {hasOlder ? (
        <View className="h-13 items-center justify-center">
          {olderLoading ? (
            <View
              accessible
              accessibilityLabel={t("mobile.chat.history.loadingOlder")}
              accessibilityState={{ busy: true }}
            >
              <Spinner size="sm" color={themeMuted} />
            </View>
          ) : olderError ? (
            <View className="self-stretch px-4">
              <RetryLine
                message={t("mobile.chat.history.olderLoadFailed")}
                onRetry={onLoadOlder}
                retrying={!canLoadOlder}
              />
            </View>
          ) : null}
        </View>
      ) : null}
      {historyState === "connecting" || historyState === "loading" ? (
        <View
          className="h-13 items-center justify-center"
          accessible
          accessibilityLabel={
            historyState === "connecting" ? t("mobile.chat.history.connecting") : t("mobile.chat.history.loading")
          }
          accessibilityState={{ busy: true }}
        >
          <Spinner size="sm" color={themeMuted} />
        </View>
      ) : historyState === "error" ? (
        <LoadFailedView title={t("mobile.chat.history.loadFailed")} onRetry={onRetryHistory} />
      ) : null}
    </>
  );
  const listFooter = (
    <>
      {/* A folded reply above keeps its row gap, so the rows move up by it to stay where they were. */}
      <Animated.View
        style={
          visibleActivityRows.length || thinkingSpacer ? { marginTop: -CHAT_ROW_GAP * emptyReplyCount } : undefined
        }
        onLayout={
          oneThinkingRow
            ? ({ nativeEvent }) => {
                keptThinkingRoom.set(screen.fontScale, nativeEvent.layout.height);
                setThinkingRoom(nativeEvent.layout.height);
              }
            : undefined
        }
      >
        {thinkingSpacer ? <View style={{ height: thinkingRoom }} /> : null}
        {foldedRoom.height > 0 ? <FoldingRoom key={foldedRoom.serial} height={foldedRoom.height} /> : null}
        <ComposerHold off={visibleActivityRows.some((spec) => spec.leaving || spec.gone)}>
          {visibleActivityRows.map((spec) => (
            <ComposerEmerge
              key={spec.key}
              exiting={spec.leaving ? undefined : WAITING_OUT}
              leaving={spec.leaving}
              gone={spec.gone}
            >
              <ChatActivityRow
                spec={spec}
                foreground={foreground ?? themeForeground}
                muted={muted ?? themeMuted}
                fill={plainBubbleFill}
              />
            </ComposerEmerge>
          ))}
        </ComposerHold>
      </Animated.View>
      {activityAccessory}
      {onRespondApproval && approvals.length ? (
        <View className="gap-3 pb-3">
          {approvals.map((approval) => (
            <ChatApprovalCard
              key={String(approval.requestId)}
              approval={approval}
              agentName={agentsById.get(approval.agentId)?.name ?? target.name}
              showAgentName={target.kind === "channel"}
              serverName={serverName}
              canAnswer={canSend}
              respond={(decision) => onRespondApproval(approval, decision)}
              readsWhole={readsWholeApprovals && onLoadWholeApproval !== undefined}
              loadWhole={() => onLoadWholeApproval?.(approval) ?? Promise.resolve()}
            />
          ))}
        </View>
      ) : null}
      {showStarter ? (
        <View className="gap-1 px-1 py-4">
          <Typography.Heading type="h4">{t("mobile.chat.starter.title")}</Typography.Heading>
          <Typography.Paragraph className="text-text-secondary">{t("mobile.chat.starter.body")}</Typography.Paragraph>
        </View>
      ) : null}
    </>
  );

  const swapShift = motion.swapShift;
  const pullStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: swapShift.get() - (pullShift?.get() ?? 0) }],
  }));
  const body = (
    <Animated.View
      onTouchStart={(event) => {
        motion.touchStart();
        // The list stops here, so a send still in the air gives way to its row.
        sendGhost?.handOff();
        if (selectingMessageId) onTouchStart(event);
      }}
      onTouchEnd={(event) => {
        motion.touchEnd();
        if (selectingMessageId) onTouchEnd(event);
      }}
      onTouchCancel={motion.touchCancel}
      style={[{ flex: 1 }, historyState === "ready" ? motion.historyStyle : undefined, pullStyle]}
      accessibilityElementsHidden={accessibilityHidden || (historyState === "ready" && !motion.historyVisible)}
      importantForAccessibility={
        !accessibilityHidden && (historyState !== "ready" || motion.historyVisible) ? "auto" : "no-hide-descendants"
      }
    >
      <ChatSolidSurfaceProvider surface={solidBubbleSurface}>
        <ChatImageViewerProvider serverId={target.serverId} images={images}>
          <ChatTagActionsContext value={openTaggedTab}>
            <HistoryShownContext value={historyState !== "ready" || motion.historyVisible}>
              <RoutineGroupsContext value={routineGroupsState}>
                <KeptOpenContext value={replySession.keptOpen}>
                  <ArrivalEntrancesContext value={entrances}>
                    <RowContext value={rowContext}>
                      <ChatSwipeGestureContext value={swipeGesture ?? null}>
                        <ChatTimeRevealContext value={timeReveal}>
                          <ChatTimesMountedContext value={timesMounted}>
                            <ListHeaderContext value={listHeader}>
                              <ListFooterContext value={listFooter}>
                                <RoutineOpenContext value={openRoutine}>
                                  <ChatEventActionsContext value={eventActions}>
                                    <SendGhostContext value={sendGhost ?? null}>
                                      <ComposerEdgeContext value={composerEdge ?? null}>
                                        <ReplyPillsContext value={replyPills}>
                                          <ResumeArrivalContext value={resuming}>
                                            <PreviewListContext value={listRef}>{list}</PreviewListContext>
                                          </ResumeArrivalContext>
                                        </ReplyPillsContext>
                                      </ComposerEdgeContext>
                                    </SendGhostContext>
                                  </ChatEventActionsContext>
                                </RoutineOpenContext>
                              </ListFooterContext>
                            </ListHeaderContext>
                          </ChatTimesMountedContext>
                        </ChatTimeRevealContext>
                      </ChatSwipeGestureContext>
                    </RowContext>
                  </ArrivalEntrancesContext>
                </KeptOpenContext>
              </RoutineGroupsContext>
            </HistoryShownContext>
          </ChatTagActionsContext>
        </ChatImageViewerProvider>
      </ChatSolidSurfaceProvider>
      {messageFiles.sheet}
    </Animated.View>
  );
  const pulled = pullGesture ? <GestureDetector gesture={pullGesture}>{body}</GestureDetector> : body;
  return swipeGesture ? (
    <GestureDetector gesture={swipeGesture}>
      <View style={{ flex: 1 }}>{pulled}</View>
    </GestureDetector>
  ) : (
    pulled
  );
}, sameListProps);
