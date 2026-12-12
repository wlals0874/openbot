import { GlassView } from "expo-glass-effect";
import ArrowDown from "lucide-react-native/icons/arrow-down";
import { Pressable, type ViewStyle } from "react-native";
import Animated, {
  cubicBezier,
  Keyframe,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import {
  CHAT_EASE_IN_OUT,
  CHAT_EASE_OUT,
  CHAT_MOTION,
  CHAT_SCALE,
  chatTiming,
} from "@/features/chat/model/chat-motion-tokens";
import { haptics } from "@/shared/lib/haptics";
import { useReducedMotion } from "@/shared/lib/motion";

const SIZE = 36;
const LIFT_EASE = cubicBezier(0.23, 1, 0.32, 1);
const TOUCH = 48;

const LATEST_IN = new Keyframe({
  0: { opacity: 0, transform: [{ scale: CHAT_SCALE.latestFrom }] },
  100: { opacity: 1, transform: [{ scale: 1 }], easing: CHAT_EASE_OUT },
})
  .duration(CHAT_MOTION.latestIn)
  .reduceMotion(ReduceMotion.System);
const LATEST_OUT = new Keyframe({
  0: { opacity: 1, transform: [{ scale: 1 }] },
  100: { opacity: 0, transform: [{ scale: CHAT_SCALE.latestFrom }], easing: CHAT_EASE_IN_OUT },
})
  .duration(CHAT_MOTION.latestOut)
  .reduceMotion(ReduceMotion.System);

// The round glass button that jumps back to the newest message. It sits centred above the composer
// and moves with it, so it rides the keyboard.
export function ChatLatestButton({
  accessibilityLabel,
  color,
  fallbackBackground,
  liquidGlassAvailable,
  lift = 0,
  onPress,
}: {
  accessibilityLabel: string;
  color: string;
  fallbackBackground: ViewStyle["backgroundColor"];
  liquidGlassAvailable: boolean;
  lift?: number;
  onPress: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const pressStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  return (
    <Animated.View
      entering={reducedMotion ? undefined : LATEST_IN}
      exiting={reducedMotion ? undefined : LATEST_OUT}
      className="absolute -top-14 self-center"
    >
      <Animated.View
        style={{
          transform: [{ translateY: -lift }],
          transitionProperty: "transform",
          transitionDuration: reducedMotion ? 0 : CHAT_MOTION.composerResize,
          transitionTimingFunction: LIFT_EASE,
        }}
      >
        <Pressable
          accessibilityLabel={accessibilityLabel}
          accessibilityRole="button"
          style={{ width: TOUCH, height: TOUCH, alignItems: "center", justifyContent: "center" }}
          onPress={() => {
            if (!reducedMotion) {
              scale.set(
                withSequence(
                  withTiming(CHAT_SCALE.latestPressed, chatTiming(CHAT_MOTION.latestPress)),
                  withTiming(1, chatTiming(CHAT_MOTION.latestPress, CHAT_EASE_IN_OUT)),
                ),
              );
            }
            void haptics.impact("light");
            onPress();
          }}
        >
          <Animated.View style={pressStyle}>
            <GlassView
              glassEffectStyle={{ style: liquidGlassAvailable ? "regular" : "none", animate: false }}
              isInteractive={false}
              pointerEvents="none"
              style={{
                alignItems: "center",
                backgroundColor: liquidGlassAvailable ? "transparent" : fallbackBackground,
                borderCurve: "continuous",
                borderRadius: SIZE / 2,
                height: SIZE,
                justifyContent: "center",
                overflow: "hidden",
                width: SIZE,
              }}
            >
              <ArrowDown color={color} size={18} />
            </GlassView>
          </Animated.View>
        </Pressable>
      </Animated.View>
    </Animated.View>
  );
}
