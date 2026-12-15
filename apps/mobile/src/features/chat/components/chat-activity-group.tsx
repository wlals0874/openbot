import { useContext, useEffect, useRef } from "react";
import { View } from "react-native";
import {
  type ActivityGroup,
  type ActivityItem,
  activityExchanges,
  activityRuns,
} from "@/features/chat/model/chat-messages";
import { useText } from "@/shared/lib/text";
import { CircleX, Layers } from "@/shared/ui/icons";
import {
  ACTIVITY_ICON_SIZE,
  ACTIVITY_ICON_STROKE,
  ActivityLineIn,
  ChatActivityLine,
  ExpandChevron,
  useActivityColors,
} from "./chat-activity-line";
import {
  AgentStack,
  ChatExchangeGroup,
  ChatExchangeMarker,
  exchangeParticipants,
  type MarkerContext,
} from "./chat-exchange-marker";
import { RoutineGroupsContext, RoutineMarkerRow, RoutineRunGroupRow } from "./chat-routine-marker";
import { useKeptOpen } from "./use-kept-open";

export function ChatActivityGroup({
  group,
  agents,
  agentsById,
  fade = false,
}: MarkerContext & { group: ActivityGroup; fade?: boolean }) {
  const { t, format } = useText();
  const colors = useActivityColors();
  const { collapse } = useContext(RoutineGroupsContext);
  const [open, setOpen] = useKeptOpen(`activity:${group.id}`, !collapse);
  const runs = activityRuns(group);
  const exchanges = activityExchanges(group);
  const {
    count: agentCount,
    agents: participants,
    label: agentsLabel,
  } = exchangeParticipants(exchanges, agentsById, t);
  const items = format.list(
    [
      runs.length > 0 ? t("mobile.chat.activityGroup.runs", { count: runs.length }) : null,
      exchanges.length > 0 ? t("mobile.chat.activityGroup.messages", { count: exchanges.length }) : null,
    ].filter((part) => part !== null),
  );
  const failedRun = runs.find((run) => run.event === "failed");
  // Items that join the group after it first showed fade in; the ones it opened with, or that came
  // while it was folded, show as they are.
  const known = useRef<ReadonlySet<string>>(new Set(group.items.map((item) => item.id)));
  // Opening the group with a tap fades its items in under the turning chevron, rather than cutting
  // them in. The rows below make room at once: the list doesn't animate a row's height.
  const tapped = useRef(false);
  useEffect(() => {
    known.current = new Set(group.items.map((item) => item.id));
  }, [group.items]);
  return (
    <View>
      <ActivityLineIn fade={fade}>
        <ChatActivityLine
          icon={
            failedRun ? (
              <CircleX size={ACTIVITY_ICON_SIZE} strokeWidth={ACTIVITY_ICON_STROKE} color={colors.danger} />
            ) : (
              <Layers size={ACTIVITY_ICON_SIZE} strokeWidth={ACTIVITY_ICON_STROKE} color={colors.muted} />
            )
          }
          label={agentCount > 0 ? t("mobile.chat.activityGroup.group", { items }) : items}
          name={agentCount > 0 ? agentsLabel : undefined}
          nameIcon={<AgentStack agents={participants} />}
          accessibilityLabel={[
            t(open ? "mobile.chat.activityGroup.hide" : "mobile.chat.activityGroup.show", {
              items,
              agents: agentsLabel,
            }),
            failedRun ? t(failedRun.label) : null,
          ]
            .filter(Boolean)
            .join(", ")}
          accessibilityState={{ expanded: open }}
          onPress={() => {
            tapped.current = true;
            setOpen((value) => !value);
          }}
          trailing={<ExpandChevron open={open} />}
        />
      </ActivityLineIn>
      {open ? (
        <View className="ps-5">
          {group.items.map((item) => (
            <ActivityLineIn key={item.id} fade={tapped.current || !known.current.has(item.id)}>
              <ActivityItemRow item={item} agents={agents} agentsById={agentsById} />
            </ActivityLineIn>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function ActivityItemRow({ item, agents, agentsById }: MarkerContext & { item: ActivityItem }) {
  if (item.kind === "routine") return <RoutineMarkerRow message={item} />;
  if (item.kind === "routine-run-group") return <RoutineRunGroupRow group={item} />;
  if (item.kind === "exchange-group") return <ChatExchangeGroup group={item} agents={agents} agentsById={agentsById} />;
  return <ChatExchangeMarker message={item} agents={agents} agentsById={agentsById} />;
}
