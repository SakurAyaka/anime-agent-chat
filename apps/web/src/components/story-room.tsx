"use client";

import Link from "next/link";
import Image from "next/image";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { API_URL, api, streamApi } from "@/lib/api";

interface Turn {
  id: string;
  role: "USER" | "NARRATOR";
  content: string;
  metadata?: { evaluation?: Record<string, unknown> };
}
interface ModelConfig {
  id: string;
  name: string;
  modelName: string;
  purpose: "TEXT" | "IMAGE";
  status: string;
}
interface StoryImage {
  id: string;
  turnId?: string;
  prompt: string;
  constraints: string;
  size: string;
  createdAt: string;
  modelConfig: { name: string; modelName: string };
}
interface LoreEntry {
  id: string;
  name: string;
  content: string;
  keywords: string[];
  enabled: boolean;
  priority: number;
}
interface Story {
  id: string;
  title: string;
  premise: string;
  worldSetting?: string;
  style?: string;
  summary?: string;
  summaryTurnCount: number;
  status: "ACTIVE" | "ARCHIVED";
  character: { name: string; type: "ORIGINAL" | "NON_ORIGINAL" };
  modelConfig: { modelName: string };
  turns: Turn[];
  loreEntries: LoreEntry[];
  images: StoryImage[];
}

export function StoryRoom({ id }: { id: string }) {
  const [story, setStory] = useState<Story | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [generating, setGenerating] = useState(false);
  const [notice, setNotice] = useState("");
  const [imageModels, setImageModels] = useState<ModelConfig[]>([]);
  const [imageModelId, setImageModelId] = useState("");
  const [imageTurn, setImageTurn] = useState<Turn | null>(null);
  const [imageExcerpt, setImageExcerpt] = useState("");
  const [imageInstruction, setImageInstruction] = useState("");
  const [imageBusy, setImageBusy] = useState(false);
  const [evaluation, setEvaluation] = useState<Record<string, unknown> | null>(
    null,
  );
  const load = useCallback(async () => {
    try {
      const [result, configs] = await Promise.all([
        api<Story>("/stories/" + id),
        api<ModelConfig[]>("/model-configs"),
      ]);
      setStory(result);
      setTurns(result.turns);
      setImageModels(
        configs.filter(
          (item) => item.status === "ACTIVE" && item.purpose === "IMAGE",
        ),
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "加载故事失败");
    }
  }, [id]);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await api(`/stories/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          title: form.get("title"),
          premise: form.get("premise"),
          worldSetting: form.get("worldSetting") || null,
          style: form.get("style") || null,
        }),
      });
      setNotice("故事设定已保存。");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "保存失败");
    }
  }

  async function resumeStory() {
    try {
      await api(`/stories/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "ACTIVE" }),
      });
      setNotice("故事已恢复，可以继续生成。");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "恢复故事失败");
    }
  }

  async function createLore(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    const keywords = String(form.get("keywords") ?? "")
      .split(/[，,\n]/)
      .map((item) => item.trim())
      .filter(Boolean);
    try {
      await api(`/stories/${id}/lore`, {
        method: "POST",
        body: JSON.stringify({
          name: form.get("name"),
          content: form.get("content"),
          keywords,
          priority: Number(form.get("priority") ?? 0),
          enabled: true,
        }),
      });
      target.reset();
      setNotice("世界书条目已添加；关键词命中时会自动注入故事上下文。");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "添加世界书失败");
    }
  }

  async function toggleLore(entry: LoreEntry) {
    await api(`/stories/${id}/lore/${entry.id}`, {
      method: "PATCH",
      body: JSON.stringify({ enabled: !entry.enabled }),
    });
    await load();
  }

  async function editLore(entry: LoreEntry) {
    const content = window.prompt("修改世界书内容", entry.content)?.trim();
    if (!content || content === entry.content) return;
    await api(`/stories/${id}/lore/${entry.id}`, {
      method: "PATCH",
      body: JSON.stringify({ content }),
    });
    await load();
  }

  async function removeLore(entry: LoreEntry) {
    if (!window.confirm(`删除世界书条目“${entry.name}”？`)) return;
    await api(`/stories/${id}/lore/${entry.id}`, { method: "DELETE" });
    await load();
  }

  async function editTurn(turn: Turn) {
    const content = window.prompt("编辑这段内容", turn.content)?.trim();
    if (!content || content === turn.content) return;
    try {
      await api(`/stories/${id}/turns/${turn.id}`, {
        method: "PATCH",
        body: JSON.stringify({ content }),
      });
      setNotice("段落已更新，后续生成会使用修改后的正文。");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "编辑失败");
    }
  }

  async function removeTurn(turn: Turn) {
    if (!window.confirm("永久删除这一段？故事摘要将自动重新计算。")) return;
    try {
      await api(`/stories/${id}/turns/${turn.id}`, { method: "DELETE" });
      setNotice("段落已删除。");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "删除段落失败");
    }
  }

  async function rollbackTo(turn: Turn) {
    if (!window.confirm("回退到这一段？它之后的所有段落都会永久删除。")) return;
    try {
      const result = await api<{ removed: number }>(
        `/stories/${id}/turns/${turn.id}/rollback`,
        { method: "POST", body: JSON.stringify({ inclusive: false }) },
      );
      setNotice(`已回退并删除 ${result.removed} 个后续段落。`);
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "回退失败");
    }
  }

  async function cancel() {
    try {
      await api(`/stories/${id}/cancel`, { method: "POST" });
      setNotice("已请求停止故事生成。");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "停止失败");
    }
  }

  async function generate(instruction?: string, regenerate = false) {
    if (generating || !story) return;
    const placeholderId = `stream-${crypto.randomUUID()}`;
    if (!regenerate) {
      setTurns((items) => [
        ...items,
        {
          id: `user-${placeholderId}`,
          role: "USER",
          content: instruction ?? "",
        },
        { id: placeholderId, role: "NARRATOR", content: "" },
      ]);
    } else {
      setTurns((items) =>
        items.map((turn, index) =>
          index === items.length - 1 && turn.role === "NARRATOR"
            ? { ...turn, content: "" }
            : turn,
        ),
      );
    }
    setGenerating(true);
    setEvaluation(null);
    setNotice("故事规划 Skill 正在整理场景和连续性约束…");
    try {
      await streamApi(
        `/stories/${id}/generate`,
        { instruction, regenerate, clientRequestId: crypto.randomUUID() },
        (type, data) => {
          if (type === "meta") setNotice("故事生成 Skill 正在续写…");
          if (type === "chunk") {
            const chunk = (data as { content: string }).content;
            setTurns((items) => {
              if (regenerate) {
                return items.map((turn, index) =>
                  index === items.length - 1 && turn.role === "NARRATOR"
                    ? { ...turn, content: turn.content + chunk }
                    : turn,
                );
              }
              return items.map((turn) =>
                turn.id === placeholderId
                  ? { ...turn, content: turn.content + chunk }
                  : turn,
              );
            });
          }
          if (type === "evaluation") {
            setEvaluation(data as Record<string, unknown>);
            setNotice("故事评估 Skill 已检查角色一致性、情节逻辑和连续性。");
          }
        },
      );
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "故事生成失败");
      await load();
    } finally {
      setGenerating(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const instruction = String(
      new FormData(target).get("instruction") ?? "",
    ).trim();
    if (!instruction) return;
    target.reset();
    await generate(instruction, false);
  }

  function prepareImage(turn: Turn) {
    const selected = window.getSelection()?.toString().trim() ?? "";
    const excerpt =
      selected && turn.content.includes(selected) ? selected : turn.content;
    setImageTurn(turn);
    setImageExcerpt(excerpt.slice(0, 12000));
    setNotice(
      selected
        ? "已使用你选中的正文；请选择生图模型后生成。"
        : "未检测到正文选区，将使用整个段落生成情景图。",
    );
  }

  async function generateImage() {
    if (!imageTurn || !imageModelId || !imageExcerpt.trim()) return;
    setImageBusy(true);
    setNotice(
      story?.character.type === "NON_ORIGINAL"
        ? "正在联网检索人物形象参考并提炼角色外观要点，然后生成情景图……"
        : "正在根据角色设定和故事选段生成情景图……",
    );
    try {
      await api("/stories/" + id + "/images", {
        method: "POST",
        body: JSON.stringify({
          turnId: imageTurn.id,
          excerpt: imageExcerpt,
          modelConfigId: imageModelId,
          instruction: imageInstruction || undefined,
          size: "1024x1024",
        }),
      });
      setImageTurn(null);
      setImageExcerpt("");
      setImageInstruction("");
      setNotice("故事情景图已生成并保存。");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "故事生图失败");
    } finally {
      setImageBusy(false);
    }
  }

  async function removeImage(image: StoryImage) {
    if (!window.confirm("永久删除这张故事图片？")) return;
    try {
      await api("/stories/" + id + "/images/" + image.id, { method: "DELETE" });
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "删除图片失败");
    }
  }
  const canRegenerate = turns.some((turn) => turn.role === "NARRATOR");
  return (
    <main className="app-shell">
      <Link href="/stories">← 故事列表</Link>
      <h1>{story?.title ?? "加载中…"}</h1>
      {story?.status === "ARCHIVED" && (
        <div className="panel compact-panel">
          <p>这是已归档的历史故事。正文仍然完整保留，恢复后可以继续生成。</p>
          <button type="button" onClick={() => void resumeStory()}>
            恢复并继续故事
          </button>
        </div>
      )}
      {story && (
        <details className="panel compact-panel">
          <summary>故事设定</summary>
          <form className="form-stack" onSubmit={saveSettings}>
            <label>
              标题
              <input name="title" defaultValue={story.title} required />
            </label>
            <label>
              故事前提
              <textarea name="premise" defaultValue={story.premise} required />
            </label>
            <label>
              世界设定
              <textarea
                name="worldSetting"
                defaultValue={story.worldSetting ?? ""}
              />
            </label>
            <label>
              文风
              <input name="style" defaultValue={story.style ?? ""} />
            </label>
            <button>保存设定</button>
          </form>
        </details>
      )}
      {story && (
        <details className="panel compact-panel">
          <summary>长期故事摘要</summary>
          <p>
            {story.summary || "故事达到一定长度后，系统会自动压缩早期剧情。"}
          </p>
          <small>已压缩回合：{story.summaryTurnCount}</small>
        </details>
      )}
      {story && (
        <details className="panel compact-panel">
          <summary>世界书（{story.loreEntries.length}）</summary>
          <p>无关键词的条目始终生效；有关键词的条目只在当前剧情命中时注入。</p>
          <form className="form-stack" onSubmit={createLore}>
            <label>
              条目名称
              <input name="name" required placeholder="例如：旧车站规则" />
            </label>
            <label>
              关键词
              <input name="keywords" placeholder="逗号分隔；留空表示始终生效" />
            </label>
            <label>
              优先级
              <input
                name="priority"
                type="number"
                min={-100}
                max={100}
                defaultValue={0}
              />
            </label>
            <label>
              内容
              <textarea name="content" required maxLength={10000} />
            </label>
            <button>添加世界书条目</button>
          </form>
          <section className="list">
            {story.loreEntries.map((entry) => (
              <article className="feature-card" key={entry.id}>
                <span className="badge">优先级 {entry.priority}</span>
                <h3>{entry.name}</h3>
                <p>{entry.content}</p>
                <small>
                  {entry.keywords.length
                    ? `关键词：${entry.keywords.join("、")}`
                    : "始终生效"}{" "}
                  · {entry.enabled ? "已启用" : "已停用"}
                </small>
                <div className="button-row">
                  <button
                    className="small"
                    type="button"
                    onClick={() => void toggleLore(entry)}
                  >
                    {entry.enabled ? "停用" : "启用"}
                  </button>
                  <button
                    className="small button-link secondary"
                    type="button"
                    onClick={() => void editLore(entry)}
                  >
                    编辑内容
                  </button>
                  <button
                    className="small danger"
                    type="button"
                    onClick={() => void removeLore(entry)}
                  >
                    删除
                  </button>
                </div>
              </article>
            ))}
          </section>
        </details>
      )}
      <section className="story-flow">
        {!turns.length && story && (
          <article className="story-premise">
            <strong>故事前提</strong>
            <p>{story.premise}</p>
          </article>
        )}
        {turns.map((turn) => (
          <article
            className={
              turn.role === "USER" ? "story-instruction" : "story-passage"
            }
            key={turn.id}
          >
            <strong>
              {turn.role === "USER"
                ? "导演指令"
                : (story?.character.name ?? "故事")}
            </strong>
            <p>{turn.content || "…"}</p>
            {!generating && (
              <div className="button-row">
                <button
                  className="small button-link secondary"
                  type="button"
                  onClick={() => void editTurn(turn)}
                >
                  编辑
                </button>
                <button
                  className="small button-link secondary"
                  type="button"
                  onClick={() => void rollbackTo(turn)}
                >
                  回退至此
                </button>
                {turn.role === "NARRATOR" && (
                  <button
                    className="small"
                    type="button"
                    onClick={() => prepareImage(turn)}
                  >
                    选段生图
                  </button>
                )}
                <button
                  className="small danger"
                  type="button"
                  onClick={() => void removeTurn(turn)}
                >
                  删除本段
                </button>
              </div>
            )}
          </article>
        ))}
      </section>
      {imageTurn && (
        <section className="panel wide-panel form-stack">
          <h2>故事选段生图</h2>
          <p>
            {story?.character.type === "NON_ORIGINAL"
              ? "非原创角色会联网搜索人物立绘或设定图。参考图只用于锁定人物样貌，不会继承其中的场景；若没有找到，将自动把人物设定、背景和来源作品交给生图模型。"
              : "原创角色会严格依据角色卡中的物种、外貌和服饰设定生成。"}
          </p>
          <label>
            正文选段
            <textarea
              value={imageExcerpt}
              onChange={(event) => setImageExcerpt(event.target.value)}
              maxLength={12000}
            />
          </label>
          <label>
            生图模型
            <select
              value={imageModelId}
              onChange={(event) => setImageModelId(event.target.value)}
              required
            >
              <option value="">请选择生图模型</option>
              {imageModels.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.name} · {model.modelName}
                </option>
              ))}
            </select>
          </label>
          <label>
            额外构图要求（可选）
            <input
              value={imageInstruction}
              onChange={(event) => setImageInstruction(event.target.value)}
              maxLength={2000}
              placeholder="例如：横向镜头、雨夜逆光"
            />
          </label>
          <div className="button-row">
            <button
              type="button"
              disabled={imageBusy || !imageModelId}
              onClick={() => void generateImage()}
            >
              {imageBusy ? "生成中……" : "生成情景图"}
            </button>
            <button
              type="button"
              className="button-link secondary"
              disabled={imageBusy}
              onClick={() => setImageTurn(null)}
            >
              取消
            </button>
          </div>
          {!imageModels.length && <small>请先在模型配置中添加生图模型。</small>}
        </section>
      )}
      {!!story?.images.length && (
        <section className="panel wide-panel">
          <h2>故事插图</h2>
          <div className="list">
            {story.images.map((image) => (
              <article className="feature-card" key={image.id}>
                <Image
                  src={
                    API_URL +
                    "/stories/" +
                    id +
                    "/images/" +
                    image.id +
                    "/content"
                  }
                  alt="故事情景图"
                  width={1024}
                  height={1024}
                  unoptimized
                  style={{ width: "100%", height: "auto", borderRadius: 12 }}
                />
                <small>
                  {image.modelConfig.name} · {image.size}
                </small>

                <button
                  className="small danger"
                  type="button"
                  onClick={() => void removeImage(image)}
                >
                  删除图片
                </button>
              </article>
            ))}
          </div>
        </section>
      )}
      <section className="panel wide-panel composer">
        {notice && <p className="helper left">{notice}</p>}
        {evaluation && (
          <small>
            综合评分：{String(evaluation.overall ?? "-")} · 角色一致性：
            {String(evaluation.personaConsistency ?? "-")} · 剧情逻辑：
            {String(evaluation.plotLogic ?? "-")}
          </small>
        )}
        <form onSubmit={submit}>
          <textarea
            name="instruction"
            required
            placeholder="描述下一幕想发生什么；没有特别要求时，也可以写“自然续写”。"
          />
          <div className="button-row">
            <button disabled={generating || story?.status !== "ACTIVE"}>
              {generating ? "生成中…" : "继续故事"}
            </button>
            <button
              className="button-link secondary"
              type="button"
              disabled={
                generating || !canRegenerate || story?.status !== "ACTIVE"
              }
              onClick={() => void generate(undefined, true)}
            >
              重生成上一段
            </button>
            {generating && (
              <button
                className="danger"
                type="button"
                onClick={() => void cancel()}
              >
                停止生成
              </button>
            )}
          </div>
        </form>
      </section>
    </main>
  );
}
