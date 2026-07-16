import { z } from "zod";

export const healthResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.literal("api"),
  timestamp: z.string().datetime(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const usernameSchema = z
  .string()
  .trim()
  .min(3)
  .max(32)
  .regex(/^[a-zA-Z0-9_\-\u4e00-\u9fff]+$/);
export const passwordSchema = z.string().min(10).max(128);
export const credentialsSchema = z.object({
  username: usernameSchema,
  password: passwordSchema,
});
export const bootstrapAdminSchema = credentialsSchema.extend({
  displayName: z.string().trim().min(1).max(64).optional(),
});
export const loginSchema = credentialsSchema;
export const registerSchema = credentialsSchema.extend({
  displayName: z.string().trim().min(1).max(64).optional(),
});

export const modelPurposeSchema = z.enum(["TEXT", "IMAGE"]);
export const modelConfigInputSchema = z.object({
  purpose: modelPurposeSchema,
  name: z.string().trim().min(1).max(64),
  baseUrl: z.string().url().max(500),
  modelName: z.string().trim().min(1).max(128),
  apiKey: z.string().min(1).max(1000),
  timeoutMs: z.number().int().min(1000).max(300000).default(60000),
});

export const characterTypeSchema = z.enum(["ORIGINAL", "NON_ORIGINAL"]);
export const characterSourceProfileSchema = z.object({
  sourceTitle: z.string().trim().min(1).max(300),
  sourceType: z.string().trim().max(80).default("作品"),
  canonCharacterName: z.string().trim().max(120).default(""),
  timeline: z.string().trim().max(1000).optional(),
  canonBoundary: z.string().trim().max(5000).optional(),
  relationships: z.string().trim().max(5000).optional(),
  adaptationNotes: z.string().trim().max(5000).optional(),
});

export const characterProfileSchema = z.object({
  identity: z.object({
    name: z.string().trim().min(1).max(80),
    species: z.string().trim().max(80).optional(),
    ageDescription: z.string().trim().max(120).optional(),
    occupation: z.string().trim().max(120).optional(),
    appearance: z.string().trim().max(3000).optional(),
    background: z.string().trim().max(10000).default(""),
  }),
  personality: z.object({
    coreTraits: z.array(z.string().trim().min(1).max(80)).max(12).default([]),
    values: z.array(z.string().trim().min(1).max(160)).max(12).default([]),
    goals: z.array(z.string().trim().min(1).max(200)).max(12).default([]),
    fears: z.array(z.string().trim().min(1).max(200)).max(12).default([]),
  }),
  speechStyle: z.object({
    tone: z.string().trim().max(500).default(""),
    patterns: z.array(z.string().trim().min(1).max(200)).max(20).default([]),
    forbiddenExpressions: z
      .array(z.string().trim().min(1).max(200))
      .max(30)
      .default([]),
  }),
  behaviorRules: z.object({
    mustDo: z.array(z.string().trim().min(1).max(300)).max(30).default([]),
    mustNotDo: z.array(z.string().trim().min(1).max(300)).max(30).default([]),
  }),
  knowledgeBoundary: z.object({
    era: z.string().trim().max(300).optional(),
    knownTopics: z.array(z.string().trim().min(1).max(300)).max(50).default([]),
    unknownTopics: z
      .array(z.string().trim().min(1).max(300))
      .max(50)
      .default([]),
  }),
  exampleDialogues: z
    .array(
      z.object({
        user: z.string().trim().min(1).max(1000),
        character: z.string().trim().min(1).max(2000),
      }),
    )
    .max(20)
    .default([]),
});

export const characterCreateSchema = z
  .object({
    type: characterTypeSchema.default("ORIGINAL"),
    sourceProfile: characterSourceProfileSchema.optional(),
    profile: characterProfileSchema,
    summary: z.string().trim().max(1000).optional(),
    changeNote: z.string().trim().max(500).optional(),
  })
  .superRefine((value, context) => {
    if (value.type === "NON_ORIGINAL" && !value.sourceProfile) {
      context.addIssue({
        code: "custom",
        path: ["sourceProfile"],
        message: "非原创角色必须填写来源作品信息。",
      });
    }
  });

export const characterUpdateSchema = characterCreateSchema;

export const conversationCreateSchema = z.object({
  characterId: z.string().cuid(),
  modelConfigId: z.string().cuid(),
  title: z.string().trim().min(1).max(120).optional(),
});
export const conversationUpdateSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
});
export const chatMessageSchema = z.object({
  content: z.string().trim().min(1).max(12000),
  clientRequestId: z.string().uuid(),
});

export const storyParticipantRoleSchema = z.enum([
  "PRIMARY",
  "SUPPORTING",
  "NARRATOR",
]);
export const storyParticipantStatusSchema = z.enum([
  "ACTIVE",
  "PAUSED",
  "LEFT",
]);
export const storyKindSchema = z.enum(["STORY", "GROUP_CHAT"]);
export const speakerPolicySchema = z.enum([
  "USER_SELECTED",
  "ROUTER_SELECTED",
  "ROUND_ROBIN",
]);
export const storyParticipantInputSchema = z.object({
  characterId: z.string().cuid(),
  modelConfigId: z.string().cuid().optional(),
  role: storyParticipantRoleSchema.default("SUPPORTING"),
  displayOrder: z.number().int().min(0).max(100).default(0),
  knowledgePolicy: z.record(z.string(), z.unknown()).default({}),
});
export const storyCreateSchema = z
  .object({
    characterId: z.string().cuid().optional(),
    participants: z.array(storyParticipantInputSchema).min(1).max(8).optional(),
    modelConfigId: z.string().cuid(),
    title: z.string().trim().min(1).max(120).optional(),
    premise: z.string().trim().min(1).max(5000),
    worldSetting: z.string().trim().max(5000).optional(),
    style: z.string().trim().max(500).optional(),
  })
  .superRefine((value, context) => {
    if (!value.characterId && !value.participants?.length) {
      context.addIssue({
        code: "custom",
        path: ["participants"],
        message: "请至少选择一个故事角色。",
      });
    }
    const ids = value.participants?.map((item) => item.characterId) ?? [];
    if (new Set(ids).size !== ids.length) {
      context.addIssue({
        code: "custom",
        path: ["participants"],
        message: "同一角色不能重复加入故事。",
      });
    }
  });
export const storyParticipantUpdateSchema = z.object({
  modelConfigId: z.string().cuid().nullable().optional(),
  role: storyParticipantRoleSchema.optional(),
  status: storyParticipantStatusSchema.optional(),
  displayOrder: z.number().int().min(0).max(100).optional(),
  knowledgePolicy: z.record(z.string(), z.unknown()).optional(),
});
export const storyUpdateSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  premise: z.string().trim().min(1).max(5000).optional(),
  worldSetting: z.string().trim().max(5000).nullable().optional(),
  style: z.string().trim().max(500).nullable().optional(),
  status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
  speakerPolicy: speakerPolicySchema.optional(),
});
export const storyGenerateSchema = z
  .object({
    instruction: z.string().trim().max(12000).optional(),
    regenerate: z.boolean().default(false),
    clientRequestId: z.string().uuid().optional(),
    mode: z.enum(["AUTO", "MANUAL"]).default("AUTO"),
    requestedParticipantIds: z.array(z.string().cuid()).max(8).default([]),
  })
  .superRefine((value, context) => {
    if (!value.regenerate && !value.instruction) {
      context.addIssue({
        code: "custom",
        path: ["instruction"],
        message: "请说明接下来希望故事如何发展。",
      });
    }
  });
export const storyTurnUpdateSchema = z.object({
  content: z.string().trim().min(1).max(30000),
});

export const storyImageCreateSchema = z.object({
  turnId: z.string().cuid(),
  excerpt: z.string().trim().min(1).max(12000),
  modelConfigId: z.string().cuid(),
  instruction: z.string().trim().max(2000).optional(),
  size: z.enum(["1024x1024", "1024x1536", "1536x1024"]).default("1024x1024"),
});
export const imageToTextSchema = z.object({
  modelConfigId: z.string().cuid(),
  prompt: z.string().min(1).max(12000),
});
export const storyLoreEntryCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  content: z.string().trim().min(1).max(10000),
  keywords: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
  enabled: z.boolean().default(true),
  priority: z.number().int().min(-100).max(100).default(0),
});
export const storyLoreEntryUpdateSchema = storyLoreEntryCreateSchema.partial();
export const storyRollbackSchema = z.object({
  inclusive: z.boolean().default(false),
});

export const storyChapterCreateSchema = z.object({
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().max(5000).optional(),
});
export const storyChapterUpdateSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  summary: z.string().trim().max(5000).nullable().optional(),
  status: z.enum(["ACTIVE", "COMPLETED", "ARCHIVED"]).optional(),
});
export const storySceneCreateSchema = z.object({
  chapterId: z.string().cuid().optional(),
  title: z.string().trim().min(1).max(160),
  location: z.string().trim().max(300).optional(),
  timeLabel: z.string().trim().max(300).optional(),
  participants: z.array(z.string().cuid()).max(8).default([]),
  state: z.record(z.string(), z.unknown()).default({}),
});
export const storySceneUpdateSchema = z.object({
  chapterId: z.string().cuid().nullable().optional(),
  title: z.string().trim().min(1).max(160).optional(),
  location: z.string().trim().max(300).nullable().optional(),
  timeLabel: z.string().trim().max(300).nullable().optional(),
  participants: z.array(z.string().cuid()).max(8).optional(),
  state: z.record(z.string(), z.unknown()).optional(),
  status: z.enum(["ACTIVE", "COMPLETED", "ARCHIVED"]).optional(),
});
export const storyPlotThreadCreateSchema = z.object({
  sceneId: z.string().cuid().optional(),
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().min(1).max(5000),
  priority: z.number().int().min(-100).max(100).default(0),
});
export const storyPlotThreadUpdateSchema = z.object({
  sceneId: z.string().cuid().nullable().optional(),
  title: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().min(1).max(5000).optional(),
  priority: z.number().int().min(-100).max(100).optional(),
  status: z.enum(["OPEN", "PAUSED", "RESOLVED", "ABANDONED"]).optional(),
  resolution: z.string().trim().max(5000).nullable().optional(),
});
export const storyBranchCreateSchema = z.object({
  turnId: z.string().cuid().optional(),
  title: z.string().trim().min(1).max(160).optional(),
  branchLabel: z.string().trim().min(1).max(160).optional(),
});

export const groupChatCreateSchema = z.object({
  participants: z.array(storyParticipantInputSchema).min(2).max(8),
  modelConfigId: z.string().cuid(),
  title: z.string().trim().min(1).max(120).optional(),
  worldSetting: z.string().trim().max(5000).optional(),
  speakerPolicy: speakerPolicySchema.default("ROUTER_SELECTED"),
});
export const groupChatMessageSchema = z.object({
  content: z.string().trim().min(1).max(12000),
  requestedParticipantIds: z.array(z.string().cuid()).max(4).default([]),
});

export const storyFactScopeSchema = z.enum(["GLOBAL", "PARTICIPANT", "SCENE"]);
export const storyFactStatusSchema = z.enum([
  "ACTIVE",
  "SUPERSEDED",
  "INVALIDATED",
]);
export const storyFactCreateSchema = z.object({
  participantId: z.string().cuid().optional(),
  scope: storyFactScopeSchema.default("GLOBAL"),
  subject: z.string().trim().min(1).max(160),
  predicate: z.string().trim().min(1).max(160),
  content: z.string().trim().min(1).max(5000),
  attributes: z.record(z.string(), z.unknown()).default({}),
});
export const storyFactUpdateSchema = z.object({
  participantId: z.string().cuid().nullable().optional(),
  scope: storyFactScopeSchema.optional(),
  subject: z.string().trim().min(1).max(160).optional(),
  predicate: z.string().trim().min(1).max(160).optional(),
  content: z.string().trim().min(1).max(5000).optional(),
  attributes: z.record(z.string(), z.unknown()).optional(),
  status: storyFactStatusSchema.optional(),
});
export const participantKnowledgeUpdateSchema = z.object({
  state: z.enum(["KNOWN", "SUSPECTED", "FALSE_BELIEF"]),
  confidence: z.number().min(0).max(1).default(1),
});
export const memoryTypeSchema = z.enum([
  "FACT",
  "RELATIONSHIP",
  "EVENT",
  "PREFERENCE",
]);
export const memoryCreateSchema = z.object({
  characterId: z.string().cuid(),
  conversationId: z.string().cuid().optional(),
  type: memoryTypeSchema,
  content: z.string().trim().min(1).max(5000),
  pinned: z.boolean().default(false),
});
export const memoryUpdateSchema = z.object({
  type: memoryTypeSchema.optional(),
  content: z.string().trim().min(1).max(5000).optional(),
  pinned: z.boolean().optional(),
});

export const evaluationCaseInputSchema = z.object({
  characterId: z.string().cuid(),
  name: z.string().trim().min(1).max(120),
  input: z.string().trim().min(1).max(12000),
  expectations: z.object({
    mustInclude: z.array(z.string().trim().min(1).max(200)).max(20).default([]),
    mustNotInclude: z
      .array(z.string().trim().min(1).max(200))
      .max(20)
      .default([]),
    behavior: z.string().trim().max(2000).optional(),
  }),
});
export const evaluationRunInputSchema = z.object({
  modelConfigId: z.string().cuid(),
});

export type CharacterProfile = z.infer<typeof characterProfileSchema>;
export type CharacterType = z.infer<typeof characterTypeSchema>;
export type CharacterSourceProfile = z.infer<
  typeof characterSourceProfileSchema
>;
export type CharacterCreateInput = z.infer<typeof characterCreateSchema>;
export type ConversationCreateInput = z.infer<typeof conversationCreateSchema>;
export type ChatMessageInput = z.infer<typeof chatMessageSchema>;
export type MemoryCreateInput = z.infer<typeof memoryCreateSchema>;
export type EvaluationCaseInput = z.infer<typeof evaluationCaseInputSchema>;
