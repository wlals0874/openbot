import type { ReactNode } from "react";
import Animated from "react-native-reanimated";
import { COMPOSER_CARD_IN, COMPOSER_CARD_OUT } from "@/features/chat/model/chat-motion-tokens";

// A card or note that sits above the composer. It rises into place and fades out where it stands,
// instead of cutting in and out. Cards that were already there when the chat opened don't animate:
// the composer wraps its children in a LayoutAnimationConfig that skips entering on the first render.
export function ComposerCardPresence({ children }: { children: ReactNode }) {
  return (
    <Animated.View entering={COMPOSER_CARD_IN} exiting={COMPOSER_CARD_OUT}>
      {children}
    </Animated.View>
  );
}
