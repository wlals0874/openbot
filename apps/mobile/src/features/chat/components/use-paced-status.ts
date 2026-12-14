import { useEffect, useRef, useState } from "react";
import { statusWait } from "../model/status-pace";

// The status words to show: each stays for its hold, and a status that is replaced while it waits
// never shows, so a burst of steps ends in one change to the latest.
export function usePacedStatus(label: string, paced: boolean): string {
  const [shown, setShown] = useState(label);
  const shownAt = useRef(Date.now());
  useEffect(() => {
    if (label === shown) return;
    const timer = setTimeout(
      () => {
        shownAt.current = Date.now();
        setShown(label);
      },
      paced ? statusWait(shownAt.current, Date.now()) : 0,
    );
    return () => clearTimeout(timer);
  }, [label, shown, paced]);
  return shown;
}
