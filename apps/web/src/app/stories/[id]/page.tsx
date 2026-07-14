import { StoryRoom } from "@/components/story-room";
export default async function StoryRoomPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <StoryRoom id={id} />;
}
