import type { QueueDelivery } from "@openbot/contracts/ipc";

// A message the host steers into the running turn may be queued for a moment before the host takes
// it in. It only belongs in the queue card when the host could not steer it.
export function waitsInQueueCard(delivery: Pick<QueueDelivery, "id" | "steerFallback">, steered: ReadonlySet<string>) {
  return Boolean(delivery.steerFallback) || !steered.has(delivery.id);
}

// As on the desktop, a send while the host steers never waits in the queue card, even behind queued
// messages: it goes into the list, and the host steers it into the turn that runs or starts next.
export function sendSteers(input: { steersBusySend: boolean }): boolean {
  return input.steersBusySend;
}
