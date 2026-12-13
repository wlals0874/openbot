import type { LegendListRef } from "@legendapp/list/react-native";
import { type RefObject, useEffect } from "react";
import { Dimensions, Platform, type ScaledSize } from "react-native";

const IPHONE = Platform.OS === "ios" && !Platform.isPad;
const ANDROID = Platform.OS === "android";
const SETTLE_FRAMES = 12;

function shortSide(size: ScaledSize): number {
  return Math.min(size.width, size.height);
}

type Anchor = { kind: "end" } | { kind: "row"; key: string; offset: number };

function anchorOf(list: LegendListRef): Anchor | null {
  const state = list.getState();
  if (state.data.length === 0) return null;
  if (state.isAtEnd) return { kind: "end" };
  const row = list.anchorVisibleContent({ hold: false });
  if (!row) return null;
  const position = state.positionByKey(row.key);
  return position === undefined ? null : { kind: "row", key: row.key, offset: state.scroll - position };
}

function restoreAnchor(list: LegendListRef, anchor: Anchor): void {
  const state = list.getState();
  if (anchor.kind === "end") {
    if (state.distanceFromEnd > 0.5) void list.scrollToEnd({ animated: false });
    return;
  }
  const position = state.positionByKey(anchor.key);
  if (position === undefined) return;
  const offset = Math.max(0, position + anchor.offset);
  if (Number.isFinite(offset) && Math.abs(offset - state.scroll) > 0.5) {
    void list.scrollToOffset({ offset, animated: false });
  }
}

export function useFoldScrollAnchor(listRef: RefObject<LegendListRef | null>, getRevision: () => number): void {
  useEffect(() => {
    if (!IPHONE && !ANDROID) return;
    let width = Dimensions.get("window").width;
    let display = shortSide(Dimensions.get("screen"));
    let frame: number | null = null;
    const subscription = Dimensions.addEventListener("change", (sizes: { window: ScaledSize; screen: ScaledSize }) => {
      const widthChanged = sizes.window.width !== width;
      const displayChanged = shortSide(sizes.screen) !== display;
      width = sizes.window.width;
      display = shortSide(sizes.screen);
      if (IPHONE ? !widthChanged : !displayChanged) return;
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      const revision = getRevision();
      if (revision < 0) return;
      const list = listRef.current;
      const anchor = list ? anchorOf(list) : null;
      if (!list || !anchor) return;
      let frames = 0;
      const keep = () => {
        frame = null;
        if (listRef.current !== list || getRevision() !== revision) return;
        restoreAnchor(list, anchor);
        frames += 1;
        frame = frames < SETTLE_FRAMES ? requestAnimationFrame(keep) : null;
      };
      frame = requestAnimationFrame(keep);
    });
    return () => {
      subscription.remove();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [getRevision, listRef]);
}
