import { ChatRoom } from "@/components/chat-room";
export default async function ChatRoomPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ChatRoom id={id} />;
}
