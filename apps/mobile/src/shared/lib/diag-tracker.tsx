import { usePathname, useSegments } from "expo-router";
import { type ReactNode, useEffect } from "react";
import { type GestureResponderEvent, View } from "react-native";
import { useFrameCallback } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { diag } from "./diag-log";

// Logs screen changes and every touch start (position only) for local diagnostics.
export function DiagTracker({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const segments = useSegments();
  const route = segments.join("/");
  useEffect(() => diag("nav", { path: pathname, route }), [pathname, route]);
  // UI thread frame gaps: what the eye sees as stutter even when JS is free.
  useFrameCallback((frame) => {
    "worklet";
    const gap = frame.timeSincePreviousFrame ?? 0;
    if (gap > 50 && gap < 5000) scheduleOnRN(diag, "ui.stall", { ms: Math.round(gap) });
  });
  const touch = (event: GestureResponderEvent) => {
    const { pageX, pageY, touches } = event.nativeEvent;
    diag("touch", { x: Math.round(pageX), y: Math.round(pageY), fingers: touches?.length });
    return false;
  };
  return (
    <View style={{ flex: 1 }} onStartShouldSetResponderCapture={touch}>
      {children}
    </View>
  );
}
