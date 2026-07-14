import { PrismaClient, MemoryType } from "@prisma/client";
import Redis from "ioredis";

interface MemoryJob {
  ownerId: string;
  characterId: string;
  conversationId: string;
  sourceMessageId: string;
  content: string;
  skill?: string;
}

const prisma = new PrismaClient();
const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", {
  maxRetriesPerRequest: null,
});
let running = true;

function keywords(content: string) {
  return [
    ...new Set(
      content
        .toLowerCase()
        .split(/[\s,，。！？!?、:：;；"'()（）]+/)
        .map((value) => value.trim())
        .filter((value) => value.length >= 2)
        .slice(0, 20),
    ),
  ];
}

function classify(content: string): MemoryType {
  if (/喜欢|不喜欢|偏好|讨厌/.test(content)) return "PREFERENCE";
  if (/关系|朋友|恋人|家人|同伴|我们/.test(content)) return "RELATIONSHIP";
  if (/发生|刚才|曾经|以后|约定/.test(content)) return "EVENT";
  return "FACT";
}

function shouldRemember(content: string) {
  return (
    content.length >= 6 &&
    content.length <= 1000 &&
    /我叫|我是|我有|我的|我住|我来自|喜欢|讨厌|希望|想要|习惯|生日|工作|职业|专业|家人|朋友|恋人|以后|约定/.test(
      content,
    )
  );
}

function summarize(content: string) {
  const sentence = content
    .replace(/^(?:请)?(?:帮我)?记住[，,:：\s]*/u, "")
    .split(/[\n。！？!?]/)[0]
    .trim()
    .slice(0, 240);
  return sentence
    .replace(/^我叫/u, "用户名叫")
    .replace(/^我是/u, "用户是")
    .replace(/^我不喜欢/u, "用户不喜欢")
    .replace(/^我讨厌/u, "用户不喜欢")
    .replace(/^我喜欢/u, "用户喜欢")
    .replace(/^我的/u, "用户的")
    .replace(/^我/u, "用户");
}

async function processJob(job: MemoryJob) {
  const content = job.content.trim();
  if (!shouldRemember(content)) return;
  const summary = summarize(content);
  if (!summary) return;
  const duplicate = await prisma.agentMemory.findFirst({
    where: {
      ownerId: job.ownerId,
      characterId: job.characterId,
      content: summary,
      status: "ACTIVE",
      invalidatedAt: null,
    },
  });
  if (duplicate) return;
  await prisma.agentMemory.create({
    data: {
      ownerId: job.ownerId,
      characterId: job.characterId,
      conversationId: job.conversationId,
      sourceMessageId: job.sourceMessageId,
      type: classify(content),
      content: summary,
      keywords: keywords(summary),
      confidence: 0.75,
    },
  });
}

async function run() {
  console.log("memory worker started");
  while (running) {
    const result = await redis.brpop("queue:memory-extraction", 5);
    if (!result) continue;
    try {
      await processJob(JSON.parse(result[1]) as MemoryJob);
    } catch (error) {
      console.error(
        "memory job failed",
        error instanceof Error ? error.message : error,
      );
    }
  }
}

async function shutdown() {
  running = false;
  await redis.quit();
  await prisma.$disconnect();
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
void run().catch(async (error) => {
  console.error("worker stopped", error);
  await shutdown();
  process.exitCode = 1;
});
