# Vanilla chat

The agent chat as it is on main (eb0a750479), kept so that a test build can show the released chat next to the
chat with the new scroll and motion work. Settings > Animations > Vanilla chat picks which one an agent chat and
an agent thread open with. A change shows when the chat or thread is opened again.

Every file the agent chat and thread screens load that differs between this branch and main is here, taken from
main, at the same path as in `features/chat`. Main's thread screen (`features/servers/screens/agent-task-screen.tsx`)
is at `servers/screens/agent-task-screen.tsx`. Files that are the same as on main but import one of these files are
copied too, so that the whole chat runs main's code. Imports of every other file point at their usual place.
Only imports were changed.

Left at their usual place because this branch only adds to them and main's code reads them the same way:
`shared/ui/icons.tsx`, `settings/model/motion.ts`, `workspace/model/agent-activity.ts`, `chat/model/chat-messages.ts`,
`chat/model/chat-layout.ts`, `chat/components/chat-activity-line.tsx` and the `mobile.chat` messages.

Side question and channel chats stay on the test chat.

Do not change these files; take them again from main when main moves.
