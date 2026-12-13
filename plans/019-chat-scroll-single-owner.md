# 019 — One owner for the chat list's scroll offset

- **Status**: DONE
- **Base**: `99d8b03a0` (stage 2 of the chat motion work, on top of `64ff94765`)
- **Severity**: HIGH
- **Category**: Motion, Robustness
- **Decision**: our motion engine (`use-chat-motion.ts`) is the only writer while the chat is on screen.
  The library keeps only "keep the rows in view when older history is put above them", and only while
  our engine does not move the list.

## Problem

Upstream `004a4d0e9` left the offset to the list library: `scrollToEnd` and `scrollToIndex` only. This
branch writes the offset itself, frame by frame, with a spring, and follows the keyboard. Part of the
library's own automatic movement is still on. Two writers in the same frame give the jumps seen on the
phone, and each jump got a patch of its own (`use-chat-motion.ts` is 1787 lines).

## Inventory: every writer of the chat list offset

Code read at `99d8b03a0`. "Ours" are calls made by this app; "library" are moves that
`@legendapp/list` 3.7.2 or `react-native-keyboard-controller` 1.22.7 (`KeyboardChatScrollView`) make by
themselves. Line numbers are those of `99d8b03a0`.

### Ours

| # | Writer | Where | Turned on when | Can overlap with |
|---|---|---|---|---|
| O1 | Spring, every frame (`scrollTo(position)`) | `use-chat-motion.ts:637` | `moving` and no touch, drag, momentum or keyboard move. Owners: send, arrival, growth, resize, anchor, latest | L1 when `followsEnd` and the owner is send or latest (`motionDriver` lets those two spring while the library follows the end). L2-size when a row above the view changes height during the spring. L4 for one frame before `liftFrozen` catches up (it is set by a reaction, a frame after `moving`). |
| O2 | Spring finish (`scrollTo(target)`) | `use-chat-motion.ts:601` | the spring settles and nothing else holds the list | Same as O1. |
| O3 | Keyboard ride | `use-chat-motion.ts:778` | a keyboard change starts while `liftFrozen` (push, send hold, inset hold, ride) | None by design: `freeze` stops L3 and L4. |
| O4 | Held opening `scrollToEnd` | `use-chat-motion.ts:351` | the opening was held (`holdOpening`) and is released | L1 during the opening follow (600 ms). Both go to the end. |
| O5 | Android placing `scrollToEnd` | `use-chat-motion.ts:398` | Android only, before the first reveal | L6. Not on iOS. |
| O6 | `openAt` `scrollToIndex`, up to 6 tries | `use-chat-motion.ts:1393` | open at an unread line, a kept place or a focused message | L2-data when history lands while it tries. |
| O7 | `openAt` landing `scrollToOffset` | `use-chat-motion.ts:1424` | `openLanding` says the end is near enough | Same as O6. |
| O8 | Prepend refix `scrollToOffset` | `chat-message-list.tsx:2919` | history landed above and the offset did not move with it (`prependAnswer` = missed), no finger | L2-data, which should have done the same move. O1 when a spring runs: the refix is undone the next frame. |
| O9 | Fold or rotation anchor | `use-fold-scroll-anchor.ts:28,35` | window width changes (iPhone) or the display changes (Android, fold) | Skipped while anything moves (`getRevision` is -1). |
| — | Composer input `onScroll` | `chat-composer.tsx:1175` | reads the input's own scroll for the send ghost | Not a list writer. Listed because it was named. |

### Library

| # | Move | Prop | Turned on when | Can overlap with |
|---|---|---|---|---|
| L1 | Follow the end on data, item layout, footer and layout changes (`maintainScrollAtEnd: FOLLOW_END`) | `chat-message-list.tsx:2998` | `followsEnd`: a question waits for an answer and the list follows the end, the first 600 ms of an opening, or after the latest button swapped the window (`pinnedToLatest`), and no finger on the list | O1 and O2 for send and latest. O4. O6 and O7 do not overlap (opening follow ends before). |
| L2-data | Keep the anchor row's place when rows change above it (`maintainVisibleContentPosition.data`) | `chat-message-list.tsx:2997` | always on. `shouldRestorePosition` declines when the list starts at its first row and that row is new | O1 when history lands during a spring. O6 and O7. O8 repeats it on a miss. |
| L2-size | Keep the anchor row's place when a row above it changes height (`maintainVisibleContentPosition.size`) | same | `!followsEnd` | O1: the spring writes absolute positions computed before the change. |
| L3 | Lift the list with the keyboard (`keyboardLiftBehavior: "always"`): sets `contentOffset` once at the keyboard's start, iOS animates it on the keyboard's curve | `chat-message-list.tsx:3003`, `use-chat-motion.ts:1690` | any keyboard change while `freeze` is false | Our spring is cancelled in the same `onStart` and waits (`heldByKeyboard`), so no overlap in the move itself. It overlaps with O1 only when our `onStart` runs after the library's and the spring writes one more frame. |
| L4 | Shift by the change of the composer room (`contentInsetEndAdjustment`, `useExtraContentPadding`) | `chat-message-list.tsx:3000` | every change of `insetHeight` while `freeze` is false. `insetHeight` is our own spring toward the composer height | O1 for a frame (see O1). Otherwise held off by `insetHold` (`chat-inset-policy.ts`). |
| L5 | Frozen keyboard close clamp (`frozenClose` in `KeyboardAwareLegendList`) | library | only with the library's own `useKeyboardScrollToEnd` freeze | Not used: we pass our own `freeze`, so this never runs. |
| L6 | `initialScrollAtEnd` | `chat-message-list.tsx:2994` | first layout of a data set (opening, latest swap) | L1 during the opening. Hidden behind `historyStyle` until placed. |
| L7 | `anchoredEndSpace` | not passed | never | — |
| L8 | UIKit clamps the offset when the content or the inset shrinks | native | content shorter than the offset | Any of ours. Not a writer we can turn off. |

### Differences from `Shared/anim13-redesign/coordinator-spec.md`

| Spec | Code at `99d8b03a0` |
|---|---|
| One mover at a time (rule 1) | L1 runs at the same time as the send and latest springs when `followsEnd` is on (`motionDriver` returns spring for them). |
| Keyboard: "the push rides the keyboard curve" (rank 2) | Only while `liftFrozen`. Otherwise the library lifts (L3) and the push waits, then restarts after the keyboard. |
| "`maintainScrollAtEnd` only for question input, 600 ms opening, latest window pin, so it doesn't meet a send" (6) | A send inside the 600 ms or with a question waiting does meet it (L1 + O1). |
| Not listed | L2-size, L4 and O8 are writers the spec does not name. |
| Rotation anchor only on rotation (6) | Matches. |

## Target

| Move on screen | Writer after the change |
|---|---|
| Open at the end, the latest swap, a question waiting | Ours: `place` (instant, through the queue). L1 off. |
| Send, reply arrival, reply growth, go to the latest | Ours: spring (O1, O2). |
| Keyboard open and close | Library L3 while our engine rests; ours (O3) while it moves. Never both: `freeze` follows one function. |
| Composer height change | `insetHeight` spring is ours; the library's shift (L4) follows it only while our engine rests. |
| Older history put above | Library L2-data, only while our engine rests. Loading older waits for that. |
| Row above the view changes height while reading | Library L2-size while our engine does not follow the end. |
| Open at a row | Ours (O6, O7). |
| Rotation | Ours (O9). |

## Outcome

- `37c9996cd` turns L1 off as soon as the list shows. A first simulator count read this as a broken
  opening (56 one-frame jumps against 11). Recorded again with the app data wiped and base and branch
  back to back, the base gave the same high count: the simulator had drifted, the change had not broken
  the opening. `4d1a8b956` still gives L1 back to the library for the opening settle only (hidden list
  and the first 600 ms), the same path the base takes there. A waiting question and the latest swap are
  placed by the engine (`motionDriver` → `place`), and a running spring takes the new end as its target.
- `liftFrozen` is set in the same frame a push starts, not a frame later through a reaction.
- The library keeps L2-data (older history put above), L2-size while the engine does not follow the end,
  L3 and L4 while the engine rests (`liftFreeze`), and L6.

## Measurement

Simulator, `chat.offsetJump` per scene, app data wiped before each run, base `64ff94765` and branch
`34d138439` recorded back to back, two runs each (f3 one run). Jumps in the first 400 ms of a scene are the
opening placement and vary between runs of the same build; they are counted apart.

| Fixture | Base after 400 ms | Branch after 400 ms | Base, all | Branch, all |
|---|---|---|---|---|
| f1 openings (8 scenes) | 1, 2 | 1, 1 | 8, 7 | 8, 6 |
| f2 streaming (6 scenes) | 5, 5 | 4, 4 | 9, 12 | 10, 12 |
| f4 streaming, real turn ids (6 scenes) | 0, 0 | 0, 0 | 5, 7 | 6, 6 |
| f3 keyboard, drag, background (6 scenes) | 8 | 9 | 17 | 18 |

The one f3 jump more is older history landing: the base missed it and refixed it a frame later, the
branch kept it in the library and logged two writes in the same frame, ending at the same place.

## Patches

| Patch | Verdict | Why |
|---|---|---|
| `chat-scroll-memory` (5 min) | Kept | Decides where a chat opens. It writes once, through `openAt`, and meets no other writer. |
| `onStartReached` defer (3 s at most) | Kept | It is the "older history only while the engine rests" gate. The 3 s cap keeps history loading during a long stream. |
| `prependRefix` | Kept, now also held while the engine moves | The phone logged misses of 6927 and 10110 pt that the library did not keep. The simulator never misses, so there is no proof it can go. Held during a spring, it no longer meets O1. |
| `chat-arrival-recheck` | Kept | Not a writer. Rows without a size are read when they are measured, for the arrival stop rules. |
| `chat-arrival-retry` | Kept | Not a writer. One more look for an arrival held by layout, for the same rules. |
