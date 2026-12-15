import { isLiquidGlassAvailable } from "expo-glass-effect";
import { router } from "expo-router";
import { useThemeColor } from "heroui-native/hooks";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, Pressable, ScrollView, Text, View, type ViewInstance } from "react-native";
import { KeyboardGestureArea } from "react-native-keyboard-controller";
import Animated, { useAnimatedRef, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChatComposer } from "@/features/chat/components/chat-composer";
import { ChatEndPullRing, useChatEndPull } from "@/features/chat/components/chat-end-pull";
import { ChatHeader } from "@/features/chat/components/chat-header";
import { ChatLatestButton } from "@/features/chat/components/chat-latest-button";
import { ChatMessageList } from "@/features/chat/components/chat-message-list";
import {
  CHAT_MOTION_DEFAULTS,
  CHAT_MOTION_DUET,
  ChatMotionTuningContext,
} from "@/features/chat/components/chat-motion-tuning";
import { DuetReceiptContext } from "@/features/chat/components/duet-waiting-pill";
import { SendGhostLayer, useSendGhost } from "@/features/chat/components/send-ghost";
import { useChatMotion } from "@/features/chat/components/use-chat-motion";
import { latestButtonShown } from "@/features/chat/model/chat-arrival-policy";
import { chatHeaderHeight } from "@/features/chat/model/chat-layout";
import type { ChatBubbleMessage, ChatMessage } from "@/features/chat/model/chat-messages";
import type { AgentChatTarget } from "@/features/chat/model/chat-target";
import { useMotionPreferences } from "@/features/settings/model/motion";
import { saveMotionPreference } from "@/features/settings/model/motion-storage";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { haptics } from "@/shared/lib/haptics";
import { useReducedTransparency } from "@/shared/lib/use-reduced-transparency";

// A test room for the chat's motion: the real list, bubbles, ghost and springs, fed with example rows
// kept on the phone. Nothing here reaches a server or a real chat. The scenes follow chat-mockup.html.

// A test screen for the motion work, in Korean only on purpose: it is never translated or shipped as a feature.
export const LAB_TEXT = {
  entry: "채팅 움직임 시험",
  entryNote: "예시 글로만 움직이는 시험 화면이에요. 서버나 실제 대화에는 닿지 않아요.",
  kicker: "시험 화면",
  title: "채팅 움직임",
  latest: "맨 아래로",
  placeholder: "예시 글을 써 보세요",
  read: "읽음",
};
// Example statuses of a long turn, one after another, the last longer than the 400 characters the
// chat keeps of one, to see how the row moves between them and cuts the longest.
const LONG_STEPS = [
  "예시 단계 1: 파일 목록을 읽는 중이에요",
  "예시 단계 2: 자리만 채우는 조금 더 긴 상태 문장이에요, 실제 작업이 아니에요",
  "예시 단계 3: 짧게",
  "예시 단계 4: 한 줄을 훌쩍 넘길 만큼 긴 예시 상태예요. 화면 폭보다 길면 어떻게 잘리는지 보려고 넣었어요",
  Array.from({ length: 12 }, (_, part) => `예시 단계 5-${part + 1}: 자리만 채우는 긴 상태 문장이에요.`).join(" "),
];
const STEP_EVERY_MS = 1800;
const ROOM = "chat-lab";
const NO_MESSAGES: never[] = [];
const NO_ALIASES: ReadonlyMap<string, string> = new Map();
const NO_AGENTS: MobileAgent[] = [];
const TARGET: AgentChatTarget = {
  kind: "agent",
  id: ROOM,
  serverId: ROOM,
  name: "예시 에이전트",
  avatarSeed: ROOM,
  avatarHue: null,
  avatarColor: null,
};
const EXAMPLE_PHOTO =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAIAAABxZ0isAAAAEUlEQVR4nGOYtuoEVsQwkBIAiVphgRynq00AAAAASUVORK5CYII=";

const HISTORY: [ChatBubbleMessage["author"], string][] = [
  ["agent", "안녕하세요. 이 화면은 움직임만 보려고 만든 예시예요."],
  ["user", "좋아요, 몇 가지 해 볼게요"],
  ["agent", "네. 글은 모두 자리만 맞춘 예시 문장이에요. 실제 대화 내용은 들어 있지 않아요."],
  ["user", "목록을 위로 끌어 볼게요"],
  ["agent", "위로 올리면 아래쪽에 ↓ 버튼이 나와요."],
  ["user", "보내기도 해 볼게요"],
  ["agent", "입력창 아래 ↑를 누르면 돼요."],
  ["user", "알겠어요"],
  ["agent", "목록을 끌어 올려 볼 수 있게 예시 줄을 조금 더 넣었어요."],
  ["user", "좋아요"],
  ["agent", "예시 줄이에요. 길이를 섞어 두었어요."],
  ["user", "하나 더"],
  ["agent", "네, 예시 답장이에요."],
  ["user", "위로 올려 볼게요"],
  [
    "agent",
    "예시 문장이 여러 줄로 넘어가는 경우예요. 자리만 맞춘 글이라 내용은 없어요. 줄이 세 줄쯤 되도록 길게 썼어요.",
  ],
  ["agent", "예시 답장이에요. 줄이 두 줄로 넘어가는 경우를 보려고 조금 길게 썼어요."],
  ["user", "예시 질문"],
];
const TEXT = {
  one: "예시 메시지 한 줄",
  two: "예시 질문이 두 줄로 넘어가는 길이의 글이에요. 자리만 맞춘 문장이에요",
  more: "하나 더 보내요",
  short: "예시 답장이에요. 한 줄 반쯤 되는 길이로 맞췄어요.",
  long: Array.from({ length: 34 }, (_, i) => `예시 긴 답장의 ${i + 1}번째 줄이에요. 자리만 맞춘 글이에요.`).join(" "),
};
// Times after a send, as in the mockup: the waiting row, then the first words of the reply.
const WAITING_AT_MS = 2800;
const REPLY_AT_MS = 4200;
const WORDS_EVERY_MS = 90;
const WORDS_PER_TICK = 3;
const TYPE_EVERY_MS = 28;
const KEYBOARD_WAIT_MS = 450;
// The variants from the duet recording (reports/duet-apply-plan.md): the ghost's width closes ahead of its
// place (about 230ms against 370ms), and a one-line reply grows out of its pill in about 200ms.

type Scene = "one" | "two" | "photo" | "long" | "twice" | "reading" | "sendup" | "kb" | "reset";
const SCENES: { scene: Scene; label: string }[] = [
  { scene: "one", label: "한 줄 보내기" },
  { scene: "two", label: "두 줄 글" },
  { scene: "photo", label: "사진+글" },
  { scene: "long", label: "긴 답 받기" },
  { scene: "twice", label: "연달아 두 번" },
  { scene: "reading", label: "위에서 읽는 중 답" },
  { scene: "sendup", label: "위로 올린 채 보내기" },
  { scene: "kb", label: "키보드 열고 닫기" },
  { scene: "reset", label: "처음 상태로" },
];

function historyRows(): ChatMessage[] {
  return HISTORY.map(([author, body], index) => ({
    id: `lab-history-${index}`,
    kind: "message",
    author,
    body,
    streaming: false,
    status: "completed",
  }));
}

export function ChatLabScreen() {
  const insets = useSafeAreaInsets();
  const keyboardOffset = Math.max(insets.bottom, 10) - 10;
  const reducedTransparency = useReducedTransparency();
  const liquidGlassAvailable = isLiquidGlassAvailable() && !reducedTransparency;
  const [foreground, muted, fieldBackground, raised, action, actionForeground, background] = useThemeColor([
    "foreground",
    "muted",
    "default",
    "surface-tertiary",
    "accent",
    "accent-foreground",
    "background",
  ]);

  const [messages, setMessages] = useState<ChatMessage[]>(historyRows);
  const [widthFirst, setWidthFirst] = useState(false);
  const [quickMorph, setQuickMorph] = useState(false);
  // The waiting row comes with the turn's status, as in the duet, or at once as the chat has it now.
  const [waitAtOnce, setWaitAtOnce] = useState(false);
  const [duetWaiting, setDuetWaiting] = useState(false);
  // The duet shows a reply's words line by line, never word by word.
  const [textReveal, setTextReveal] = useState(true);

  const duetChat = useMotionPreferences((state) => state.duetChat);
  const allDuet = widthFirst && quickMorph && !waitAtOnce && duetWaiting && !textReveal;
  const setAllDuet = (on: boolean) => {
    setWidthFirst(on);
    setQuickMorph(on);
    setWaitAtOnce(!on);
    setDuetWaiting(on);
    setTextReveal(!on);
  };
  const tuning = useMemo(
    () => ({
      ghostWidthOmega: widthFirst ? CHAT_MOTION_DUET.ghostWidthOmega : CHAT_MOTION_DEFAULTS.ghostWidthOmega,
      replyMorphMs: quickMorph ? CHAT_MOTION_DUET.replyMorphMs : CHAT_MOTION_DEFAULTS.replyMorphMs,
      duetWaiting,
      // The duet's reply has no writing effect.
      textReveal: textReveal && !duetWaiting,
    }),
    [widthFirst, quickMorph, duetWaiting, textReveal],
  );
  const [awaitingTurn, setAwaitingTurn] = useState(false);
  // The waiting row with a status as long as the chat lets one be.
  const [longStatus, setLongStatus] = useState(false);
  const [statusStep, setStatusStep] = useState(0);
  const [draft, setDraft] = useState("");
  const [focusVersion, setFocusVersion] = useState(0);
  const [sendVersion, setSendVersion] = useState(0);
  const [autoReply, setAutoReply] = useState(true);
  const [longReply, setLongReply] = useState(false);
  const [photo, setPhoto] = useState(false);
  const [note, setNote] = useState("장면을 누르거나 직접 써서 보내 보세요.");
  const serial = useRef(0);
  const run = useRef(0);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  const lastUserId = messages.findLast((row) => row.kind === "message" && row.author === "user")?.id ?? null;
  // The read mark stays under the last sent message until a reply comes.
  const lastWords = messages.findLast((row) => row.kind === "message");
  const readId = lastWords?.kind === "message" && lastWords.author === "user" ? lastWords.id : null;
  const receiptDot = useAnimatedRef<ViewInstance>();
  const receiptFlown = useSharedValue(false);
  const receipt = useMemo(
    () => (duetWaiting ? { messageId: readId, label: LAB_TEXT.read, dotRef: receiptDot, flown: receiptFlown } : null),
    [duetWaiting, readId, receiptDot, receiptFlown],
  );
  const motion = useChatMotion(
    chatHeaderHeight(insets.top),
    keyboardOffset,
    true,
    messages.length > 0,
    lastUserId,
    null,
    false,
    false,
    duetWaiting,
  );
  const composerCardRef = useAnimatedRef<ViewInstance>();
  const listTopRef = useAnimatedRef<ViewInstance>();
  const listFrame = useMemo(
    () => ({
      topRef: listTopRef,
      viewportRef: motion.scrollViewRef,
      scrollOffset: motion.scrollOffset,
      top: chatHeaderHeight(insets.top),
    }),
    [listTopRef, motion.scrollViewRef, motion.scrollOffset, insets.top],
  );
  const sendGhost = useSendGhost(motion.moving, composerCardRef, listFrame, ROOM);
  const composerEdge = useMemo(
    () => ({ cardRef: composerCardRef, moving: motion.moving, list: listFrame }),
    [composerCardRef, motion.moving, listFrame],
  );
  const endPull = useChatEndPull({
    motion,
    enabled: true,
    onOpen: () => setNote("끝 너머로 당겨서 열기까지 갔어요. 시험 화면이라 아무것도 열지 않아요."),
  });

  const later = useCallback((ms: number, action: () => void) => {
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      action();
    }, ms);
    timers.current.add(timer);
  }, []);
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending) clearTimeout(timer);
      pending.clear();
    };
  }, []);

  const reply = useCallback(
    (long: boolean) => {
      const words = (long ? TEXT.long : TEXT.short).split(" ");
      const id = `lab-reply-${serial.current++}`;
      const waitAt = waitAtOnce ? 0 : WAITING_AT_MS;
      setStatusStep(0);
      if (waitAtOnce) setAwaitingTurn(true);
      else later(WAITING_AT_MS, () => setAwaitingTurn(true));
      // A long turn walks through its steps before the reply comes.
      const steps = longStatus ? LONG_STEPS.length : 0;
      for (let step = 1; step < steps; step++) later(waitAt + step * STEP_EVERY_MS, () => setStatusStep(step));
      later(steps ? waitAt + steps * STEP_EVERY_MS : REPLY_AT_MS, () => {
        setAwaitingTurn(false);
        // The duet's reply comes whole, in one go; the chat's streams in a few words at a time.
        let shown = 0;
        const tick = () => {
          shown = duetWaiting ? words.length : Math.min(words.length, shown + WORDS_PER_TICK);
          const streaming = shown < words.length;
          const row: ChatMessage = {
            id,
            kind: "message",
            author: "agent",
            body: words.slice(0, shown).join(" "),
            streaming,
            status: streaming ? "streaming" : "completed",
          };
          setMessages((current) =>
            current.some((item) => item.id === id)
              ? current.map((item) => (item.id === id ? row : item))
              : [...current, row],
          );
          if (streaming) later(WORDS_EVERY_MS, tick);
        };
        tick();
      });
    },
    [later, waitAtOnce, longStatus, duetWaiting],
  );

  const send = (value: string) => {
    const body = value.trim();
    if (!body && !photo) return false;
    motion.beginSend();
    void haptics.impact();
    const id = `outbox:lab-${serial.current++}`;
    const row: ChatMessage = {
      id,
      kind: "message",
      author: "user",
      body,
      streaming: false,
      status: "completed",
      attachments: photo
        ? [
            {
              id: `${id}-photo`,
              name: "example.png",
              mimeType: "image/png",
              size: 0,
              kind: "image",
              previewKind: "none",
              previewUrl: EXAMPLE_PHOTO,
              width: 1200,
              height: 900,
            },
          ]
        : undefined,
    };
    setMessages((current) => [...current, row]);
    setDraft("");
    // As in the chat: a plain text send flies as a ghost; one with a photo comes up from the composer.
    // The duet's comes up from the composer too, and pops out of its tail corner.
    if (!photo && !duetWaiting) sendGhost.start(id);
    setPhoto(false);
    if (autoReply) reply(longReply);
    return true;
  };

  const wait = (ms: number, ticket: number) =>
    new Promise<boolean>((resolve) => later(ms, () => resolve(run.current === ticket)));

  const type = async (text: string, ticket: number) => {
    setFocusVersion((version) => version + 1);
    if (!(await wait(KEYBOARD_WAIT_MS, ticket))) return false;
    for (let index = 1; index <= text.length; index += 1) {
      setDraft(text.slice(0, index));
      if (!(await wait(TYPE_EVERY_MS, ticket))) return false;
    }
    return wait(250, ticket);
  };

  // Moves the list as a finger would: the drag starts, the list goes up, the drag ends where it stopped.
  const scrollUp = async (by: number, ticket: number, animated: boolean) => {
    motion.onScrollBeginDrag();
    const offset = Math.max(0, motion.scrollOffset.get() - by);
    void motion.listRef.current?.scrollToOffset({ offset, animated });
    await wait(animated ? 460 : 50, ticket);
    motion.onScrollEndDrag({ nativeEvent: { contentOffset: { x: 0, y: offset } } });
  };

  const reset = () => {
    for (const timer of timers.current) clearTimeout(timer);
    timers.current.clear();
    sendGhost.cancelAll();
    Keyboard.dismiss();
    setAwaitingTurn(false);
    setDraft("");
    setPhoto(false);
    setMessages(historyRows());
    motion.pinToLatest();
  };

  const play = async (scene: Scene) => {
    const ticket = ++run.current;
    const label = SCENES.find((item) => item.scene === scene)?.label ?? scene;
    setNote(`장면: ${label}`);
    const sendNow = () => setSendVersion((version) => version + 1);
    if (scene === "reset") return reset();
    if (scene === "one" || scene === "two") {
      if (await type(TEXT[scene], ticket)) sendNow();
    }
    if (scene === "photo") {
      setPhoto(true);
      if (await type(TEXT.two.slice(0, 20), ticket)) sendNow();
    }
    if (scene === "long") {
      setAutoReply(true);
      setLongReply(true);
      if (await type(TEXT.one, ticket)) sendNow();
    }
    if (scene === "twice") {
      if (!(await type(TEXT.one, ticket))) return;
      sendNow();
      if (!(await wait(400, ticket))) return;
      setDraft(TEXT.more);
      if (await wait(16, ticket)) sendNow();
    }
    if (scene === "reading") {
      setAutoReply(true);
      if (!(await type(TEXT.one, ticket))) return;
      sendNow();
      Keyboard.dismiss();
      if (await wait(900, ticket)) await scrollUp(420, ticket, true);
    }
    if (scene === "sendup") {
      await scrollUp(500, ticket, false);
      if (!(await wait(500, ticket))) return;
      if (await type(TEXT.one, ticket)) sendNow();
    }
    if (scene === "kb") {
      Keyboard.dismiss();
      if (!(await wait(300, ticket))) return;
      setFocusVersion((version) => version + 1);
      if (await wait(1000, ticket)) Keyboard.dismiss();
    }
  };

  const chip = (label: string, onPress: () => void, on = false) => (
    <Pressable
      key={label}
      onPress={onPress}
      className="rounded-full px-3 py-1.5"
      style={{ backgroundColor: on ? String(action) : String(fieldBackground) }}
    >
      <Text style={{ color: on ? String(actionForeground) : String(foreground), fontSize: 13 }}>{label}</Text>
    </Pressable>
  );

  return (
    <ChatMotionTuningContext value={tuning}>
      <DuetReceiptContext value={receipt}>
        <Animated.View
          ref={sendGhost.rootRef}
          collapsable={false}
          className="flex-1"
          style={{ backgroundColor: background }}
        >
          <KeyboardGestureArea
            style={{ flex: 1 }}
            textInputNativeID="chat-composer-input"
            interpolator="ios"
            enableSwipeToDismiss
          >
            <ChatHeader
              target={TARGET}
              kicker={LAB_TEXT.kicker}
              title={LAB_TEXT.title}
              fallbackBackground={fieldBackground}
              foreground={foreground}
              liquidGlassAvailable={liquidGlassAvailable}
              topInset={insets.top}
              onBack={() => router.back()}
            />
            <ChatMessageList
              bubbleSurface={String(background)}
              pullGesture={endPull.gesture}
              pullShift={endPull.shift}
              agents={NO_AGENTS}
              target={TARGET}
              motion={motion}
              sendGhost={sendGhost.context}
              composerEdge={composerEdge}
              sending={false}
              awaitingTurn={awaitingTurn}
              activity={
                awaitingTurn && longStatus
                  ? { turnId: null, phase: "working", detail: LONG_STEPS[statusStep] ?? null }
                  : undefined
              }
              keyboardOffset={keyboardOffset}
              canSend
              online
              appActive
              activeTurnId={null}
              foreground={foreground}
              historyState="ready"
              messages={messages}
              messageAliases={NO_ALIASES}
              referenceMessages={NO_MESSAGES}
              hasOlder={false}
              olderCursor={null}
              olderLoading={false}
              olderError={false}
              onLoadOlder={() => {}}
              muted={muted}
              showStarter={false}
              topInset={insets.top}
              onRetryHistory={() => {}}
            />
            <View
              className="absolute inset-x-0 gap-1.5"
              style={{ top: chatHeaderHeight(insets.top) + 4, zIndex: 12 }}
              pointerEvents="box-none"
            >
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="always"
                contentContainerStyle={{ gap: 6, paddingHorizontal: insets.left + 12 }}
              >
                {SCENES.map(({ scene, label }) => chip(label, () => void play(scene)))}
              </ScrollView>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="always"
                contentContainerStyle={{ gap: 6, paddingHorizontal: insets.left + 12 }}
              >
                {chip(autoReply ? "답 자동: 켬" : "답 자동: 끔", () => setAutoReply((on) => !on), autoReply)}
                {chip(longReply ? "답 길이: 긴 답" : "답 길이: 짧은 답", () => setLongReply((on) => !on), longReply)}
                {chip(photo ? "사진 붙음" : "사진 붙이기", () => setPhoto((on) => !on), photo)}
                {chip(
                  longStatus ? "실행줄: 여러 단계 (길게)" : "실행줄: 보통",
                  () => setLongStatus((on) => !on),
                  longStatus,
                )}
              </ScrollView>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="always"
                contentContainerStyle={{ gap: 6, paddingHorizontal: insets.left + 12 }}
              >
                {chip(allDuet ? "전부 듀엣: 켬" : "전부 듀엣: 끔", () => setAllDuet(!allDuet), allDuet)}
                {chip(
                  duetChat ? "실제 채팅에 듀엣: 켬" : "실제 채팅에 듀엣: 끔",
                  () => void saveMotionPreference("duetChat", !duetChat),
                  duetChat,
                )}
                {chip(
                  textReveal ? "답 글자 효과: 켬 (지금)" : "답 글자 효과: 끔",
                  () => setTextReveal((on) => !on),
                  !textReveal,
                )}
                {chip(
                  duetWaiting ? "대기·답 모양: 듀엣 (점 알약)" : "대기·답 모양: 지금 (글자 알약)",
                  () => setDuetWaiting((on) => !on),
                  duetWaiting,
                )}
                {chip(
                  widthFirst ? "보내기: 폭 먼저 (듀엣)" : "보내기: 지금 방식",
                  () => setWidthFirst((on) => !on),
                  widthFirst,
                )}
                {chip(
                  quickMorph ? `답 모핑: ${CHAT_MOTION_DUET.replyMorphMs}ms (듀엣)` : "답 모핑: 340ms (지금)",
                  () => setQuickMorph((on) => !on),
                  quickMorph,
                )}
                {chip(
                  waitAtOnce ? "대기 줄: 보내자마자 (지금)" : "대기 줄: 상태 신호 때 (듀엣)",
                  () => setWaitAtOnce((on) => !on),
                  waitAtOnce,
                )}
              </ScrollView>
              <Text
                numberOfLines={2}
                style={{ color: String(muted), fontSize: 12, paddingHorizontal: insets.left + 14 }}
              >
                {note}
              </Text>
            </View>
            <Animated.View
              style={[{ position: "absolute", left: 0, right: 0, bottom: 0 }, motion.composerStyle]}
              pointerEvents="box-none"
              onLayout={motion.onComposerLayout}
            >
              <ChatEndPullRing pull={endPull} target={TARGET} />
              {latestButtonShown(false, motion.atBottom, motion.farFromLatest) && motion.historyVisible ? (
                <ChatLatestButton
                  accessibilityLabel={LAB_TEXT.latest}
                  color={String(foreground)}
                  fallbackBackground={fieldBackground}
                  liquidGlassAvailable={liquidGlassAvailable}
                  onPress={motion.pinToLatest}
                />
              ) : null}
              <ChatComposer
                sendRetryVersion={0}
                replyTarget={null}
                replyFocusVersion={0}
                focusVersion={focusVersion}
                sendVersion={sendVersion}
                onCancelReply={() => {}}
                mentionAgents={NO_AGENTS}
                action={action}
                actionForeground={actionForeground}
                agentName={TARGET.name}
                placeholder={LAB_TEXT.placeholder}
                bottomInset={insets.bottom}
                disabled={false}
                draft={draft}
                fallbackBackground={fieldBackground}
                foreground={foreground}
                liquidGlassAvailable={liquidGlassAvailable}
                muted={muted}
                raised={raised}
                onChangeDraft={setDraft}
                onSend={send}
                sendGhost={sendGhost}
                cardRef={composerCardRef}
                keyboardProgress={motion.keyboardProgress}
              />
            </Animated.View>
          </KeyboardGestureArea>
          <SendGhostLayer ghost={sendGhost} />
        </Animated.View>
      </DuetReceiptContext>
    </ChatMotionTuningContext>
  );
}
