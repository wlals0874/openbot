import type { ScrollView, ViewInstance } from "react-native";
import { type AnimatedRef, type MeasuredDimensions, measure, type SharedValue } from "react-native-reanimated";

// Fabric measures a view inside the list against the scroll offset its shadow tree last heard of. That
// offset trails a running push by frames and then catches up in one jump, so a row measured on its own
// stutters across the screen. A row is measured against a marker at the top of the list's content
// instead, which trails by the same amount, and then placed by the offset the list really has.
export type ListFrame = {
  topRef: AnimatedRef<ViewInstance>;
  viewportRef: AnimatedRef<ScrollView>;
  scrollOffset: SharedValue<number>;
  // Where the marker sits in the list's content: the content's top padding.
  top: number;
};

export type ListPlace = { pageY: number; contentY: number };

export function placeInList(list: ListFrame, view: MeasuredDimensions): ListPlace | null {
  "worklet";
  const marker = measure(list.topRef);
  const viewport = measure(list.viewportRef);
  if (!marker || !viewport) return null;
  const contentY = view.pageY - marker.pageY + list.top;
  return { contentY, pageY: viewport.pageY + contentY - list.scrollOffset.get() };
}
