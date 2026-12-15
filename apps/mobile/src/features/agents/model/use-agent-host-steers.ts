import { canAdministerServer } from "@openbot/contracts/ipc";
import { useQuery } from "@tanstack/react-query";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import {
  type MobileAgent,
  type MobileServer,
  useMobileWorkspaceActions,
} from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";

// Whether the host steers a message sent while the agent is busy into the running turn, as the
// desktop composer reads it. Only an admin can read the agent's host settings; without them the
// answer is no, so a busy send keeps going through the queue card.
export function useAgentHostSteers(agent: Pick<MobileAgent, "id" | "serverId">, server: MobileServer | undefined) {
  const workspace = useMobileWorkspaceActions();
  const queryScope = useQueryScope();
  const settings = useQuery({
    queryKey: queryKeys.agentRecord(queryScope, agent.serverId, agent.id, "host"),
    queryFn: () => workspace.loadAgentHostSettings(agent.id, agent.serverId),
    enabled: server?.state === "online" && canAdministerServer(server?.role),
    retry: false,
  });
  const current = settings.data;
  return current ? (current.busyMessageMode ?? current.defaultBusyMessageMode) === "steer" : false;
}
