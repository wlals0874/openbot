import type { QueueDelivery } from "@openbot/contracts/ipc";

// A message the host steers into the running turn may be queued for a moment before the host takes
// it in. It only belongs in the queue card when the host could not steer it.
export function waitsInQueueCard(delivery: Pick<QueueDelivery, "id" | "steerFallback">, steered: ReadonlySet<string>) {
  return Boolean(delivery.steerFallback) || !steered.has(delivery.id);
}

// A send during a turn goes straight into the list when the host steers it, as on the desktop. One
// that would wait behind queued messages or replies still joins the queue card.
export function sendSteers(input: {
  steersBusySend: boolean;
  activeTurnId: string | null;
  waitingAhead: number;
  replies: number;
}): boolean {
  return input.steersBusySend && input.activeTurnId !== null && input.waitingAhead === 0 && input.replies === 0;
}
