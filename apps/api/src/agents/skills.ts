import type { AgentStage } from '@prisma/client';
import type { ProviderMessage } from '../models/openai-compatible.provider';

export interface AgentSkill<TInput, TOutput> {
  id: string;
  version: string;
  stage: AgentStage;
  description: string;
  mode: 'STRUCTURED' | 'STREAM' | 'DETERMINISTIC';
  buildMessages(input: TInput): ProviderMessage[];
  parse?(content: string): TOutput;
}

export interface IntentResult {
  intent: string;
  emotion: string;
  scene: string;
  risks: string[];
  responseGuidance: string[];
}

export interface EvaluationResult {
  overall: number;
  personaConsistency: number;
  styleConsistency: number;
  contextContinuity: number;
  violations: string[];
  note: string;
}

function parseJson<T>(content: string): T {
  const normalized = content
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  return JSON.parse(normalized) as T;
}

export const intentAnalysisSkill: AgentSkill<
  { currentInput: string; context: ProviderMessage[] },
  IntentResult
> = {
  id: 'intent-analysis',
  version: '1.0.0',
  stage: 'INTENT',
  description: '识别用户意图、情绪、场景和角色回复约束。',
  mode: 'STRUCTURED',
  buildMessages: ({ currentInput, context }) => [
    {
      role: 'system',
      content:
        '你是意图分析Skill。不要扮演角色，不输出推理过程。仅输出JSON：{"intent":"","emotion":"","scene":"","risks":[],"responseGuidance":[]}。',
    },
    {
      role: 'user',
      content: `当前输入：${currentInput}\n上下文摘要：${context
        .slice(-6)
        .map((message) => `${message.role}:${message.content.slice(0, 400)}`)
        .join('\n')}`,
    },
  ],
  parse: (content) => parseJson<IntentResult>(content),
};

export const characterResponseSkill: AgentSkill<
  { context: ProviderMessage[]; intent: IntentResult },
  string
> = {
  id: 'character-response',
  version: '1.0.0',
  stage: 'GENERATION',
  description: '依据角色清单、上下文和意图结果生成角色正文。',
  mode: 'STREAM',
  buildMessages: ({ context, intent }) => [
    ...context.slice(0, -1),
    {
      role: 'system',
      content: `本轮结构化指导：${JSON.stringify(intent)}。不要提及分析、Skill或评分。`,
    },
    context.at(-1)!,
  ],
};

export const consistencyEvaluationSkill: AgentSkill<
  {
    contextSnapshot: unknown;
    userInput: string;
    response: string;
  },
  EvaluationResult
> = {
  id: 'consistency-evaluation',
  version: '1.0.0',
  stage: 'EVALUATION',
  description: '从人格、语言风格和上下文连续性评估回复。',
  mode: 'STRUCTURED',
  buildMessages: ({ contextSnapshot, userInput, response }) => [
    {
      role: 'system',
      content:
        '你是一致性评估Skill。不要输出思维过程。仅输出JSON：{"overall":0,"personaConsistency":0,"styleConsistency":0,"contextContinuity":0,"violations":[],"note":""}，分数范围0到100。',
    },
    {
      role: 'user',
      content: `上下文：${JSON.stringify(contextSnapshot)}\n用户：${userInput}\n角色回复：${response}`,
    },
  ],
  parse: (content) => parseJson<EvaluationResult>(content),
};

export interface StoryPlanResult {
  sceneGoal: string;
  conflict: string;
  beats: string[];
  continuityConstraints: string[];
  characterGuidance: string[];
}

export interface StoryEvaluationResult {
  overall: number;
  personaConsistency: number;
  plotLogic: number;
  continuity: number;
  proseQuality: number;
  violations: string[];
  note: string;
}

export const storyPlanningSkill: AgentSkill<
  {
    premise: string;
    worldSetting?: string | null;
    storySummary?: string | null;
    lorebook?: string;
    characterManifest: unknown;
    recentStory: string;
    instruction: string;
  },
  StoryPlanResult
> = {
  id: 'story-planning',
  version: '1.0.0',
  stage: 'INTENT',
  description: '将用户的续写意图整理为场景目标、冲突、情节节点和连续性约束。',
  mode: 'STRUCTURED',
  buildMessages: (input) => [
    {
      role: 'system',
      content:
        '你是故事规划Skill。不要输出思维过程。世界书是最高优先事实层，无论条目在故事开始前还是中途加入；与故事前提、摘要或已有正文冲突时以世界书为准。严格依据角色设定和已有剧情，仅输出JSON：{"sceneGoal":"","conflict":"","beats":[],"continuityConstraints":[],"characterGuidance":[]}。',
    },
    { role: 'user', content: JSON.stringify(input) },
  ],
  parse: (content) => parseJson<StoryPlanResult>(content),
};

export const storyGenerationSkill: AgentSkill<
  {
    premise: string;
    worldSetting?: string | null;
    style?: string | null;
    storySummary?: string | null;
    lorebook?: string;
    characterManifest: unknown;
    recentStory: string;
    instruction: string;
    plan: StoryPlanResult;
  },
  string
> = {
  id: 'story-generation',
  version: '1.0.0',
  stage: 'GENERATION',
  description: '依据角色卡、世界设定、历史正文和结构化规划生成下一段故事。',
  mode: 'STREAM',
  buildMessages: (input) => [
    {
      role: 'system',
      content:
        '你是沉浸式故事叙事Skill。世界书是最高优先事实层，无论条目在故事开始前还是中途加入；与故事前提、摘要或已有正文冲突时以世界书为准。保持人物口吻、认知、动机和行为逻辑一致，禁止OOC；情节必须承接已有事实，不得无端增加重大设定。直接输出故事正文，不提及Skill、规划或评分。',
    },
    { role: 'user', content: JSON.stringify(input) },
  ],
};

export const storyEvaluationSkill: AgentSkill<
  {
    characterManifest: unknown;
    premise: string;
    recentStory: string;
    instruction: string;
    response: string;
  },
  StoryEvaluationResult
> = {
  id: 'story-evaluation',
  version: '1.0.0',
  stage: 'EVALUATION',
  description: '评估角色一致性、剧情逻辑、上下文连续性和文字质量。',
  mode: 'STRUCTURED',
  buildMessages: (input) => [
    {
      role: 'system',
      content:
        '你是故事质量评估Skill。不要输出思维过程。仅输出JSON：{"overall":0,"personaConsistency":0,"plotLogic":0,"continuity":0,"proseQuality":0,"violations":[],"note":""}，分数范围0到100。',
    },
    { role: 'user', content: JSON.stringify(input) },
  ],
  parse: (content) => parseJson<StoryEvaluationResult>(content),
};

export interface StorySummaryResult {
  summary: string;
  stableFacts: string[];
}

export const storySummarySkill: AgentSkill<
  { previousSummary?: string | null; turns: string },
  StorySummaryResult
> = {
  id: 'story-summary',
  version: '1.0.0',
  stage: 'MEMORY',
  description: '压缩较早故事回合，保留人物塑造、关系、事件因果和未解决线索。',
  mode: 'STRUCTURED',
  buildMessages: (input) => [
    {
      role: 'system',
      content:
        '你是故事上下文压缩Skill。不要输出思维过程。仅输出JSON：{"summary":"","stableFacts":[]}。必须保留人物塑造、关系变化、关键事件因果、物品、地点、时间线和未解决线索，不得创造新事实。',
    },
    { role: 'user', content: JSON.stringify(input) },
  ],
  parse: (content) => parseJson<StorySummaryResult>(content),
};

export const contextRetrievalSkill: AgentSkill<unknown, unknown> = {
  id: 'context-retrieval',
  version: '1.0.0',
  stage: 'MEMORY',
  description: '按稳定规则、摘要、相关记忆和最近消息构建受预算约束的上下文。',
  mode: 'DETERMINISTIC',
  buildMessages: () => [],
};

export const memoryExtractionSkill: AgentSkill<unknown, unknown> = {
  id: 'memory-extraction',
  version: '1.1.0',
  stage: 'MEMORY',
  description: '在独立Worker中从自然对话自动识别并总结事实、偏好、关系和事件。',
  mode: 'DETERMINISTIC',
  buildMessages: () => [],
};

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

export const characterAppearanceKeyPointsSkill: AgentSkill<
  {
    characterName: string;
    sourceTitle?: string;
    characterManifest: unknown;
    reference?: { sourceTitle?: string; sourceDomain?: string };
  },
  string
> = {
  id: 'character-appearance-key-points',
  version: '1.0.0',
  stage: 'GENERATION',
  description:
    '从角色清单、作品来源和参考图来源中提炼仅与人物形象有关的要点，供生图 Prompt 使用。',
  mode: 'DETERMINISTIC',
  buildMessages: (input) => {
    const manifest = objectValue(input.characterManifest);
    const identity = objectValue(manifest.identity);
    const sourceProfile = objectValue(manifest.sourceProfile);
    const points = [
      `人物名称：${input.characterName}`,
      input.sourceTitle ? `来源作品：${input.sourceTitle}` : '',
      stringValue(sourceProfile.canonCharacterName)
        ? `原作角色名：${stringValue(sourceProfile.canonCharacterName)}`
        : '',
      stringValue(identity.species)
        ? `物种/种族：${stringValue(identity.species)}`
        : '',
      stringValue(identity.ageDescription)
        ? `年龄感：${stringValue(identity.ageDescription)}`
        : '',
      stringValue(identity.appearance)
        ? `外貌、服饰与标志特征：${stringValue(identity.appearance)}`
        : '',
      stringValue(identity.background)
        ? `与人物形象有关的背景依据：${stringValue(identity.background).slice(0, 2000)}`
        : '',
      input.reference?.sourceTitle
        ? `参考图来源标题：${input.reference.sourceTitle}`
        : '',
      input.reference?.sourceDomain
        ? `参考图来源域名：${input.reference.sourceDomain}`
        : '',
    ].filter(Boolean);
    return [
      {
        role: 'user',
        content: [
          '人物形象要点（只约束人物，不定义故事情景）：',
          ...points.map((point) => `- ${point}`),
          '- 参考图仅用于核对脸型、五官、发型发色、瞳色、肤色、种族/物种特征、身体结构、服饰和标志物。',
          '- 不得从参考图继承背景、动作、姿势、光线、镜头、构图或情节。',
        ].join('\n'),
      },
    ];
  },
};
export const storyImagePromptSkill: AgentSkill<
  {
    characterName: string;
    characterType: 'ORIGINAL' | 'NON_ORIGINAL';
    sourceTitle?: string;
    characterManifest: unknown;
    storyPremise: string;
    worldSetting?: string | null;
    excerpt: string;
    instruction?: string;
  },
  string
> = {
  id: 'story-image-prompt',
  version: '1.0.0',
  stage: 'GENERATION',
  description:
    '把故事选段、角色清单与作品来源编译为生图提示，并硬约束种族、物种、解剖结构、服饰和标志特征。',
  mode: 'DETERMINISTIC',
  buildMessages: (input) => [
    {
      role: 'user',
      content: [
        '生成一幅高质量二次元故事情景插画。',
        `角色：${input.characterName}`,
        input.sourceTitle ? `原作：${input.sourceTitle}` : '',
        `故事前提：${input.storyPremise}`,
        input.worldSetting ? `世界设定：${input.worldSetting}` : '',
        `当前选段：${input.excerpt}`,
        input.instruction ? `额外构图要求：${input.instruction}` : '',
        `角色设定清单：${JSON.stringify(input.characterManifest)}`,
        '必须保持角色的物种、种族、身体结构、年龄感、发色、瞳色、服饰、标志物和原作画面逻辑一致。',
        '禁止增加与设定冲突的人类耳朵、兽耳、尾巴、角、翅膀、肢体、肤色、体型或其他种族特征。',
        '只表现选段中真实存在的人物、动作、环境和情绪，不得凭空改变角色身份。',
        '参考图只用于锁定人物形象，包括脸型、发型、瞳色、种族特征、服饰和标志物；不得继承参考图的背景、动作、姿势、镜头或构图。故事场景必须以当前选段为准。',
      ]
        .filter(Boolean)
        .join('\n'),
    },
  ],
};
export const imageToTextPassThroughSkill: AgentSkill<
  { prompt: string },
  string
> = {
  id: 'image-to-text-pass-through',
  version: '1.0.0',
  stage: 'GENERATION',
  description:
    '将用户原始图片和原始提示直接交给视觉生文模型，不追加任何内容约束。',
  mode: 'DETERMINISTIC',
  buildMessages: ({ prompt }) => [{ role: 'user', content: prompt }],
};
export const skillRegistry = new Map(
  [
    contextRetrievalSkill,
    intentAnalysisSkill,
    characterResponseSkill,
    consistencyEvaluationSkill,
    memoryExtractionSkill,
    storyPlanningSkill,
    storyGenerationSkill,
    storyEvaluationSkill,
    storySummarySkill,
    storyImagePromptSkill,
    characterAppearanceKeyPointsSkill,
    imageToTextPassThroughSkill,
  ].map((skill) => [`${skill.id}@${skill.version}`, skill]),
);
