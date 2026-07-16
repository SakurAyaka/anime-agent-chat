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

export const responseRepairSkill: AgentSkill<
  {
    contextSnapshot: unknown;
    userInput: string;
    response: string;
    evaluation: EvaluationResult;
  },
  string
> = {
  id: 'response-repair',
  version: '1.0.0',
  stage: 'GENERATION',
  description: '只修复一致性评估指出的问题，不自由扩写或改变用户目标。',
  mode: 'STRUCTURED',
  buildMessages: (input) => [
    {
      role: 'system',
      content:
        '你是角色回复修复Skill。只能修复evaluation中明确指出的身份、性格、语言风格、知识边界或上下文问题；不得增加新剧情、不得解释修复过程。仅输出JSON：{"content":"修复后的角色回复"}。',
    },
    { role: 'user', content: JSON.stringify(input) },
  ],
  parse: (content) => parseJson<{ content: string }>(content).content,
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
    factbook?: string;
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
        '你是故事规划Skill。不要输出思维过程。世界书是最高优先事实层，无论条目在故事开始前还是中途加入；与角色清单、事实账本、故事前提、摘要或已有正文冲突时以世界书为准。严格依据角色设定和已有剧情，仅输出JSON：{"sceneGoal":"","conflict":"","beats":[],"continuityConstraints":[],"characterGuidance":[]}。',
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
    factbook?: string;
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
        '你是沉浸式故事叙事Skill。世界书是最高优先事实层，无论条目在故事开始前还是中途加入；与角色清单、事实账本、故事前提、摘要或已有正文冲突时以世界书为准。保持人物口吻、认知、动机和行为逻辑一致，禁止OOC；情节必须承接已有事实，不得无端增加重大设定。直接输出故事正文，不提及Skill、规划或评分。',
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

export const storyRepairSkill: AgentSkill<
  {
    characterManifests: unknown[];
    premise: string;
    recentStory: string;
    instruction: string;
    response: string;
    evaluation: StoryEvaluationResult;
  },
  string
> = {
  id: 'story-repair',
  version: '1.0.0',
  stage: 'GENERATION',
  description: '根据评估证据局部修复故事正文，保持原场景结构和篇幅。',
  mode: 'STRUCTURED',
  buildMessages: (input) => [
    {
      role: 'system',
      content:
        '你是故事局部修复Skill。只修复evaluation中指出的OOC、剧情冲突、知识越界和明显语病；保持原事件顺序、人物数量、叙事视角和大致篇幅，不得自由重写。仅输出JSON：{"content":"修复后的完整正文"}。',
    },
    { role: 'user', content: JSON.stringify(input) },
  ],
  parse: (content) => parseJson<{ content: string }>(content).content,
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

export interface CharacterImageSearchQueryResult {
  queries: string[];
}

export interface CharacterReferenceAssessment {
  matches: boolean;
  confidence: number;
  visualTraits: string;
  evidence: string[];
  rejectionReason?: string;
}

export const characterImageSearchQuerySkill: AgentSkill<
  { characterName: string; sourceTitle: string },
  CharacterImageSearchQueryResult
> = {
  id: 'character-image-search-query',
  version: '1.0.0',
  stage: 'INTENT',
  description:
    '为非原创角色自动生成严格包含角色名与来源作品的形象参考图检索词。',
  mode: 'STRUCTURED',
  buildMessages: (input) => [
    {
      role: 'system',
      content:
        '你是角色形象检索Skill。用户不会参与搜索。为指定角色生成3条图片搜索词，每条必须同时包含准确角色名和准确作品名，优先官方立绘、角色设定图、角色档案和全身图，排除同人、cosplay、壁纸、其他同名角色。不要输出思维过程，只输出JSON：{"queries":[""]}。',
    },
    { role: 'user', content: JSON.stringify(input) },
  ],
  parse: (content) => parseJson<CharacterImageSearchQueryResult>(content),
};

export const characterReferenceVerificationSkill: AgentSkill<
  {
    characterName: string;
    sourceTitle: string;
    candidateTitle?: string;
    candidateDomain: string;
  },
  CharacterReferenceAssessment
> = {
  id: 'character-reference-verification',
  version: '1.0.0',
  stage: 'EVALUATION',
  description:
    '视觉核验候选图是否为指定作品中的指定角色，并提炼不可变人物特征。',
  mode: 'STRUCTURED',
  buildMessages: (input) => [
    {
      role: 'user',
      content: [
        `请核验图片是否明确展示“${input.sourceTitle}”中的“${input.characterName}”。`,
        `候选标题：${input.candidateTitle ?? '未知'}；来源域名：${input.candidateDomain}。`,
        '角色名或作品不匹配、无法确认、多人混杂且无法识别主体、cosplay、明显同人改造时，matches必须为false。',
        '只有确定匹配时才提炼脸型、五官、发型、发色、瞳色、肤色、物种/种族、身体结构、固定发饰、标志物和原作基础服装；不要描述背景、姿势、镜头、光线或情节。',
        '不要输出思维过程，只输出JSON：{"matches":true,"confidence":0.0,"visualTraits":"","evidence":[],"rejectionReason":""}。',
      ].join('\n'),
    },
  ],
  parse: (content) => parseJson<CharacterReferenceAssessment>(content),
};
export const characterAppearanceKeyPointsSkill: AgentSkill<
  {
    characterName: string;
    sourceTitle?: string;
    characterManifest: unknown;
    reference?: {
      sourceTitle?: string;
      sourceDomain?: string;
      visualTraits?: string;
    };
  },
  string
> = {
  id: 'character-appearance-key-points',
  version: '2.0.0',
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
      input.reference?.visualTraits
        ? `经视觉核验的原作人物固定特征（最高优先）：${input.reference.visualTraits}`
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
export interface CharacterCanonicalAppearanceResult {
  identitySummary: string;
  fixedTraits: string[];
  signatureOutfit: string[];
  forbiddenTraits: string[];
  evidenceBasis: string[];
  confidence: number;
}

export const characterCanonicalAppearanceSkill: AgentSkill<
  {
    characterType: 'ORIGINAL' | 'NON_ORIGINAL';
    characterName: string;
    canonicalName: string;
    sourceTitle?: string;
    explicitAppearance?: string;
    species?: string;
    ageDescription?: string;
    researchedCanon?: string;
    verifiedVisualTraits?: string;
  },
  CharacterCanonicalAppearanceResult
> = {
  id: 'character-canonical-appearance',
  version: '2.0.0',
  stage: 'GENERATION',
  description:
    '为故事线建立一次性、可复用的文字外观锚点；非原创角色以原作形象为最高优先。',
  mode: 'STRUCTURED',
  buildMessages: (input) => [
    {
      role: 'system',
      content: [
        '你是角色标准外观归档Skill，只建立人物外观档案，不续写故事。',
        '非原创角色必须以指定作品中的原作形象为最高优先，忽略同人、二创、cosplay、用户故事关系、剧情背景和与角色或作品不相关的检索片段。',
        '若资料互相冲突，优先级依次为：已视觉核验特征、明确原作设定资料、角色卡明确外貌、可靠的通用原作知识。不得把故事中的临时服装、伤痕、姿势、表情、动作和场景写入固定特征。',
        'fixedTraits写脸型、五官、发型结构、基础发色、瞳色、肤色、物种/种族、身体结构、固定发饰和标志物。signatureOutfit只写原作最具识别度的基础服装元素，后续剧情允许换装。forbiddenTraits写最容易导致角色走样的反向约束。',
        '原创角色资料稀少时，只建立少量稳定且互不冲突的基础特征，不要过度限制后续创作。每个数组最多8项，每项必须是具体、简短的可视特征。',
        '不要输出思维过程，只输出JSON：{"identitySummary":"","fixedTraits":[],"signatureOutfit":[],"forbiddenTraits":[],"evidenceBasis":[],"confidence":0.0}。',
      ].join('\n'),
    },
    { role: 'user', content: JSON.stringify(input) },
  ],
  parse: (content) => parseJson<CharacterCanonicalAppearanceResult>(content),
};
export interface StoryImageSceneCharacterResult {
  characters: Array<{
    participantId: string;
    mentionCount: number;
    scenePresent: boolean;
    actionSummary: string;
    visualState: string;
  }>;
  sceneDescription: string;
}

export const storyImageSceneCharacterSkill: AgentSkill<
  {
    selectedText: string;
    candidates: Array<{
      participantId: string;
      name: string;
      aliases: string[];
      sourceTitle?: string;
    }>;
  },
  StoryImageSceneCharacterResult
> = {
  id: 'story-image-scene-character-analysis',
  version: '1.0.0',
  stage: 'INTENT',
  description:
    '只从已有角色卡候选中识别选中文本内实际入画人物，并统计出现次数与当前视觉状态。',
  mode: 'STRUCTURED',
  buildMessages: (input) => [
    {
      role: 'system',
      content:
        '你是故事插画场景角色分析Skill。只允许从candidates中选择人物；文本里没有对应角色卡的人物、陌生名字、路人和群众一律忽略，不得创建或猜测角色。只被提及但不在当前画面的人物不计入；回忆、照片、屏幕中的人物只有文本明确要求在画面展示时才计入。全名、昵称、别名和代词必须合并到同一个participantId。mentionCount统计该角色在selectedText中的名称、别名和明确代词指代次数。characters按mentionCount从高到低排列，次数相同则按行动/对白重要性排列。不要输出思维过程，只输出JSON：{"characters":[{"participantId":"","mentionCount":0,"scenePresent":true,"actionSummary":"","visualState":""}],"sceneDescription":""}。',
    },
    { role: 'user', content: JSON.stringify(input) },
  ],
  parse: (content) => parseJson<StoryImageSceneCharacterResult>(content),
};

export interface StoryImageResultAssessment {
  characterCount: number;
  presentParticipantIds: string[];
  missingParticipantIds: string[];
  extraCharacterCount: number;
  duplicatedOrMerged: boolean;
  approved: boolean;
  note: string;
}

export const storyImageResultEvaluationSkill: AgentSkill<
  {
    expectedCharacterCount: number;
    expectedCharacters: Array<{
      participantId: string;
      name: string;
      sourceTitle?: string;
      immutableTraits: string;
    }>;
  },
  StoryImageResultAssessment
> = {
  id: 'story-image-result-evaluation',
  version: '1.0.0',
  stage: 'EVALUATION',
  description:
    '核验故事插画中的人物数量、角色完整性以及是否发生人物复制或融合。',
  mode: 'STRUCTURED',
  buildMessages: (input) => [
    {
      role: 'user',
      content: [
        '检查这张故事插画是否满足下列人物约束。只评估画面，不要补充或改写要求。',
        JSON.stringify(input),
        '画面人物总数必须等于expectedCharacterCount；expectedCharacters中的每个人都必须独立、清晰出现，不得遗漏、增加、复制或融合。',
        '不要输出思维过程，只输出JSON：{"characterCount":0,"presentParticipantIds":[],"missingParticipantIds":[],"extraCharacterCount":0,"duplicatedOrMerged":false,"approved":true,"note":""}。',
      ].join('\n'),
    },
  ],
  parse: (content) => parseJson<StoryImageResultAssessment>(content),
};

export const storyImagePromptSkill: AgentSkill<
  {
    storyPremise: string;
    worldSetting?: string | null;
    excerpt: string;
    instruction?: string;
    sceneDescription: string;
    characters: Array<{
      name: string;
      characterType: 'ORIGINAL' | 'NON_ORIGINAL';
      sourceTitle?: string;
      mentionCount: number;
      actionSummary: string;
      visualState: string;
      immutableTraits: string;
    }>;
  },
  string
> = {
  id: 'story-image-prompt',
  version: '2.1.0',
  stage: 'GENERATION',
  description:
    '按用户选中文本动态编译实际入画角色、准确人数、身份、形象与场景约束。',
  mode: 'DETERMINISTIC',
  buildMessages: (input) => {
    const count = input.characters.length;
    const characterBlocks = input.characters.map((character, index) =>
      [
        `人物${index + 1}：${character.name}`,
        character.sourceTitle ? `所属作品：${character.sourceTitle}` : '',
        `角色类型：${character.characterType === 'NON_ORIGINAL' ? '非原创角色' : '原创角色'}`,
        `选中文本内出现次数：${character.mentionCount}`,
        `稳定外貌特征：${character.immutableTraits}`,
        character.visualState
          ? `本段服饰、表情与身体状态：${character.visualState}`
          : '',
        character.actionSummary
          ? `本段动作与画面关系：${character.actionSummary}`
          : '',
      ]
        .filter(Boolean)
        .join('\n'),
    );
    return [
      {
        role: 'user',
        content: [
          '生成一幅高质量二次元故事情景插画。所有内容必须以用户本次实际选中的文本为准。',
          `【用户选中文本】\n${input.excerpt}`,
          `【动态人物数量】\n画面必须恰好包含${count}名已有角色卡人物。这个数量来自本次选中文本，不得自行增加或减少。`,
          count
            ? `【动态人物清单（按选中文本出现次数降序）】\n${characterBlocks.join('\n\n')}`
            : '【动态人物清单】\n本段没有匹配到已有角色卡人物，生成不含人物的纯场景插画。',
          `【动态场景】\n${input.sceneDescription || input.excerpt}`,
          `【故事前提】\n${input.storyPremise}`,
          input.worldSetting ? `【世界设定】\n${input.worldSetting}` : '',
          input.instruction ? `【用户附加构图要求】\n${input.instruction}` : '',
          '【硬性约束】',
          count
            ? `必须完整绘制以上${count}名不同人物。不得遗漏、增加、复制或融合人物；每名人物必须拥有独立且可辨认的面部和身体。使用能够容纳全部人物的镜头与构图。`
            : '画面中不得出现人物、人形剪影、路人或群众。',
          '人物名称、所属作品、稳定外貌特征必须彼此正确对应。非原创角色在所属作品中的固定外观优先级最高。',
          '保持脸型、五官、发型结构、基础发色、瞳色、肤色、物种/种族、身体结构、固定发饰与标志物一致。服饰、表情、动作和污损仅按选中文本明确内容变化。',
          '稳定外貌特征是当前故事线已经建立的身份锚点，后续每张图都必须逐项复用，不得重新设计脸、发型、发色、瞳色、种族结构或固定标志物。',
          '非原创角色不得画成泛化二次元人物、同人改造、cosplay、异色版本或其他作品的同名角色；必须首先还原“角色名 + 所属作品 + 固定外貌”的组合。',
          '人物外貌文字档案来自角色卡、严格匹配的原作资料与已有核验参考特征；不得复刻任何参考图的背景、动作、姿势、镜头或构图。',
          '禁止加入与设定冲突的人类耳朵、兽耳、尾巴、角、翅膀、肢体、肤色、体型或其他种族特征。',
        ]
          .filter(Boolean)
          .join('\n'),
      },
    ];
  },
};
export interface MultiAgentDirectorResult {
  sceneGoal: string;
  selectedParticipantIds: string[];
  turnOrder: string[];
  participantInstructions: Array<{
    participantId: string;
    instruction: string;
  }>;
  continuityConstraints: string[];
}

export interface CharacterProposalResult {
  participantId: string;
  intent: string;
  action: string;
  dialogue: string;
  knowledgeFactIds: string[];
}

export interface ContinuityCheckResult {
  approved: boolean;
  violations: string[];
  repairs: string[];
}

export interface GroupChatSynthesisResult {
  messages: Array<{
    participantId: string;
    type: 'DIALOGUE' | 'ACTION';
    content: string;
  }>;
}

export interface StoryFactProjectionResult {
  facts: Array<{
    scope: 'GLOBAL' | 'PARTICIPANT' | 'SCENE';
    participantId?: string;
    subject: string;
    predicate: string;
    content: string;
    knownByParticipantIds: string[];
  }>;
  relationships: Array<{
    fromParticipantId: string;
    toParticipantId: string;
    label: string;
    state: Record<string, unknown>;
  }>;
}

export const multiAgentDirectorSkill: AgentSkill<
  {
    instruction: string;
    storyContext: unknown;
    participants: unknown[];
    mode: 'AUTO' | 'MANUAL';
    requestedParticipantIds: string[];
  },
  MultiAgentDirectorResult
> = {
  id: 'multi-agent-director',
  version: '1.0.0',
  stage: 'INTENT',
  description: '选择本轮出场角色并生成有界场景计划、顺序和角色私有指令。',
  mode: 'STRUCTURED',
  buildMessages: (input) => [
    {
      role: 'system',
      content:
        '你是多角色故事导演Skill。不要输出思维过程。世界书始终是最高优先事实层。最多选择4名ACTIVE角色；MANUAL模式必须只选择requestedParticipantIds。只输出JSON：{"sceneGoal":"","selectedParticipantIds":[],"turnOrder":[],"participantInstructions":[{"participantId":"","instruction":""}],"continuityConstraints":[]}。',
    },
    { role: 'user', content: JSON.stringify(input) },
  ],
  parse: (content) => parseJson<MultiAgentDirectorResult>(content),
};

export const characterProposalSkill: AgentSkill<
  {
    participant: unknown;
    privateKnowledge: unknown[];
    sharedContext: unknown;
    directorInstruction: string;
  },
  CharacterProposalResult
> = {
  id: 'character-proposal',
  version: '1.0.0',
  stage: 'GENERATION',
  description: '让单个角色只依据自身角色卡和已知事实提出本轮行动与对白。',
  mode: 'STRUCTURED',
  buildMessages: (input) => [
    {
      role: 'system',
      content:
        '你是单角色行动Skill。不要输出思维过程，不得使用privateKnowledge之外的私密事实，不得替其他角色决定行动。只输出JSON：{"participantId":"","intent":"","action":"","dialogue":"","knowledgeFactIds":[]}。',
    },
    { role: 'user', content: JSON.stringify(input) },
  ],
  parse: (content) => parseJson<CharacterProposalResult>(content),
};

export const multiAgentContinuitySkill: AgentSkill<
  { storyContext: unknown; proposals: CharacterProposalResult[] },
  ContinuityCheckResult
> = {
  id: 'multi-agent-continuity',
  version: '1.0.0',
  stage: 'EVALUATION',
  description: '检查多角色提案中的时间线、位置、知识越界和行动冲突。',
  mode: 'STRUCTURED',
  buildMessages: (input) => [
    {
      role: 'system',
      content:
        '你是多角色连续性检查Skill。不要输出思维过程。检查世界书冲突、时间地点、物品状态、角色知识越界和互斥行动。只输出JSON：{"approved":true,"violations":[],"repairs":[]}。',
    },
    { role: 'user', content: JSON.stringify(input) },
  ],
  parse: (content) => parseJson<ContinuityCheckResult>(content),
};

export const narratorSynthesisSkill: AgentSkill<
  {
    storyContext: unknown;
    directorPlan: MultiAgentDirectorResult;
    proposals: CharacterProposalResult[];
    continuity: ContinuityCheckResult;
    style?: string | null;
  },
  string
> = {
  id: 'narrator-synthesis',
  version: '1.0.0',
  stage: 'GENERATION',
  description: '将已检查的角色提案合成为一段连贯故事正文。',
  mode: 'STREAM',
  buildMessages: (input) => [
    {
      role: 'system',
      content:
        '你是多角色故事旁白Skill。世界书是最高优先事实层。根据导演计划、角色提案和repairs合成正文；保持角色口吻区分，不新增角色不知道的事实，不提及Agent、Skill、计划或评分。直接输出故事正文。',
    },
    { role: 'user', content: JSON.stringify(input) },
  ],
};

export const groupChatSynthesisSkill: AgentSkill<
  {
    userInput: string;
    participants: unknown[];
    proposals: CharacterProposalResult[];
    continuity: ContinuityCheckResult;
  },
  GroupChatSynthesisResult
> = {
  id: 'group-chat-synthesis',
  version: '1.0.0',
  stage: 'GENERATION',
  description: '把独立角色提案整理为带明确speakerId的群聊消息数组。',
  mode: 'STRUCTURED',
  buildMessages: (input) => [
    {
      role: 'system',
      content:
        '你是多角色群聊合成Skill。必须应用continuity.repairs，只允许proposals中出现的participantId发言，不得替用户发言，不得混淆角色身份。只输出JSON：{"messages":[{"participantId":"","type":"DIALOGUE","content":""}]}。type只能是DIALOGUE或ACTION。',
    },
    { role: 'user', content: JSON.stringify(input) },
  ],
  parse: (content) => parseJson<GroupChatSynthesisResult>(content),
};

export const storyFactProjectionSkill: AgentSkill<
  {
    participants: unknown[];
    previousFacts: unknown[];
    outputTurn: string;
  },
  StoryFactProjectionResult
> = {
  id: 'story-fact-projection',
  version: '1.0.0',
  stage: 'MEMORY',
  description: '从最终正文提炼可追溯事实、角色已知范围和关系变化。',
  mode: 'STRUCTURED',
  buildMessages: (input) => [
    {
      role: 'system',
      content:
        '你是故事事实投影Skill。不要输出思维过程，不得创造正文中没有的事实。只保留会影响后续的地点、物品、状态、承诺、关系和事件结果。只输出JSON：{"facts":[{"scope":"GLOBAL","participantId":"","subject":"","predicate":"","content":"","knownByParticipantIds":[]}],"relationships":[{"fromParticipantId":"","toParticipantId":"","label":"","state":{}}]}。',
    },
    { role: 'user', content: JSON.stringify(input) },
  ],
  parse: (content) => parseJson<StoryFactProjectionResult>(content),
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
    responseRepairSkill,
    memoryExtractionSkill,
    storyPlanningSkill,
    storyGenerationSkill,
    storyEvaluationSkill,
    storyRepairSkill,
    storySummarySkill,
    storyImagePromptSkill,
    storyImageSceneCharacterSkill,
    storyImageResultEvaluationSkill,
    characterImageSearchQuerySkill,
    characterReferenceVerificationSkill,
    characterCanonicalAppearanceSkill,
    multiAgentDirectorSkill,
    characterProposalSkill,
    multiAgentContinuitySkill,
    narratorSynthesisSkill,
    groupChatSynthesisSkill,
    storyFactProjectionSkill,
    characterAppearanceKeyPointsSkill,
    imageToTextPassThroughSkill,
  ].map((skill) => [`${skill.id}@${skill.version}`, skill]),
);
