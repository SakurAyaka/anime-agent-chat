import { GroupChatRoom } from "@/components/group-chat-room";

export default async function GroupChatPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <GroupChatRoom id={id} />;
}
