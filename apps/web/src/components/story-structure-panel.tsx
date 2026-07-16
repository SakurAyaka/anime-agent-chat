"use client";

import Link from "next/link";
import { FormEvent } from "react";
import { api } from "@/lib/api";

export interface StoryChapterView {
  id: string;
  title: string;
  summary?: string | null;
  order: number;
  status: "ACTIVE" | "COMPLETED" | "ARCHIVED";
}

export interface StorySceneView {
  id: string;
  chapterId?: string | null;
  title: string;
  location?: string | null;
  timeLabel?: string | null;
  participants: string[];
  order: number;
  status: "ACTIVE" | "COMPLETED" | "ARCHIVED";
}

export interface StoryPlotThreadView {
  id: string;
  sceneId?: string | null;
  title: string;
  description: string;
  priority: number;
  status: "OPEN" | "PAUSED" | "RESOLVED" | "ABANDONED";
  resolution?: string | null;
}

interface StructureStory {
  id: string;
  participants: Array<{
    id: string;
    status: string;
    character: { name: string };
  }>;
  chapters: StoryChapterView[];
  scenes: StorySceneView[];
  plotThreads: StoryPlotThreadView[];
  snapshots: Array<{ id: string; name: string; createdAt: string }>;
  parentStory?: { id: string; title: string } | null;
  branches: Array<{
    id: string;
    title: string;
    branchLabel?: string | null;
    createdAt: string;
  }>;
}

export function StoryStructurePanel({
  story,
  onChanged,
  onNotice,
}: {
  story: StructureStory;
  onChanged: () => Promise<void>;
  onNotice: (message: string) => void;
}) {
  const activeChapter = story.chapters.find((item) => item.status === "ACTIVE");
  const activeScene = story.scenes.find((item) => item.status === "ACTIVE");

  async function perform(action: () => Promise<unknown>, message: string) {
    try {
      await action();
      onNotice(message);
      await onChanged();
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "操作失败");
    }
  }

  async function createChapter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    await perform(
      () =>
        api(`/stories/${story.id}/chapters`, {
          method: "POST",
          body: JSON.stringify({
            title: form.get("title"),
            summary: form.get("summary") || undefined,
          }),
        }),
      "新章节已建立并设为当前章节。",
    );
    target.reset();
  }

  async function createScene(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    await perform(
      () =>
        api(`/stories/${story.id}/scenes`, {
          method: "POST",
          body: JSON.stringify({
            title: form.get("title"),
            chapterId: form.get("chapterId") || undefined,
            location: form.get("location") || undefined,
            timeLabel: form.get("timeLabel") || undefined,
            participants: form.getAll("participants").map(String),
          }),
        }),
      "新场景已建立；后续正文会自动归入该场景。",
    );
    target.reset();
  }

  async function createThread(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    await perform(
      () =>
        api(`/stories/${story.id}/plot-threads`, {
          method: "POST",
          body: JSON.stringify({
            title: form.get("title"),
            description: form.get("description"),
            sceneId: form.get("sceneId") || undefined,
            priority: Number(form.get("priority") ?? 0),
          }),
        }),
      "伏笔已加入上下文，开放状态下会持续参与后续规划。",
    );
    target.reset();
  }

  async function editThread(thread: StoryPlotThreadView) {
    const description = window
      .prompt("修改伏笔说明", thread.description)
      ?.trim();
    if (!description || description === thread.description) return;
    await perform(
      () =>
        api(`/stories/${story.id}/plot-threads/${thread.id}`, {
          method: "PATCH",
          body: JSON.stringify({ description }),
        }),
      "伏笔已更新。",
    );
  }

  async function createSnapshot() {
    const name = window.prompt("快照名称", "手动快照")?.trim();
    if (!name) return;
    await perform(
      () =>
        api(`/stories/${story.id}/snapshots`, {
          method: "POST",
          body: JSON.stringify({ name }),
        }),
      "当前章节、场景、伏笔、事实和关系已保存为快照。",
    );
  }

  return (
    <details className="panel compact-panel">
      <summary>章节、场景与剧情线</summary>
      <p>
        当前章节：{activeChapter?.title ?? "未设置"} · 当前场景：
        {activeScene?.title ?? "未设置"}。开放伏笔会优先进入后续故事规划。
      </p>
      {story.parentStory && (
        <p>
          本故事来自分支：
          <Link href={`/stories/${story.parentStory.id}`}>
            {story.parentStory.title}
          </Link>
        </p>
      )}

      <h3>章节</h3>
      <section className="list">
        {story.chapters.map((chapter) => (
          <article className="feature-card" key={chapter.id}>
            <span className="badge">
              第 {chapter.order} 章 · {chapter.status}
            </span>
            <h3>{chapter.title}</h3>
            {chapter.summary && <p>{chapter.summary}</p>}
            <div className="button-row">
              {chapter.status !== "ACTIVE" && (
                <button
                  className="small"
                  type="button"
                  onClick={() =>
                    void perform(
                      () =>
                        api(`/stories/${story.id}/chapters/${chapter.id}`, {
                          method: "PATCH",
                          body: JSON.stringify({ status: "ACTIVE" }),
                        }),
                      "当前章节已切换。",
                    )
                  }
                >
                  设为当前
                </button>
              )}
              {chapter.status === "ACTIVE" && (
                <button
                  className="small button-link secondary"
                  type="button"
                  onClick={() =>
                    void perform(
                      () =>
                        api(`/stories/${story.id}/chapters/${chapter.id}`, {
                          method: "PATCH",
                          body: JSON.stringify({ status: "COMPLETED" }),
                        }),
                      "章节已完成。",
                    )
                  }
                >
                  标记完成
                </button>
              )}
              {story.chapters.length > 1 && (
                <button
                  className="small danger"
                  type="button"
                  onClick={() => {
                    if (!window.confirm(`删除章节“${chapter.title}”？`)) return;
                    void perform(
                      () =>
                        api(`/stories/${story.id}/chapters/${chapter.id}`, {
                          method: "DELETE",
                        }),
                      "章节已删除，既有正文不会删除。",
                    );
                  }}
                >
                  删除
                </button>
              )}
            </div>
          </article>
        ))}
      </section>
      <form className="form-stack" onSubmit={createChapter}>
        <label>
          新章节标题
          <input name="title" required maxLength={160} />
        </label>
        <label>
          章节目标或摘要（可选）
          <textarea name="summary" maxLength={5000} />
        </label>
        <button>开始新章节</button>
      </form>

      <h3>场景</h3>
      <section className="list">
        {story.scenes.map((scene) => (
          <article className="feature-card" key={scene.id}>
            <span className="badge">
              场景 {scene.order} · {scene.status}
            </span>
            <h3>{scene.title}</h3>
            <p>
              {[scene.location, scene.timeLabel].filter(Boolean).join(" · ") ||
                "未填写时间地点"}
            </p>
            <small>
              出场：
              {scene.participants
                .map(
                  (participantId) =>
                    story.participants.find((item) => item.id === participantId)
                      ?.character.name,
                )
                .filter(Boolean)
                .join("、") || "未限定"}
            </small>
            <div className="button-row">
              {scene.status !== "ACTIVE" && (
                <button
                  className="small"
                  type="button"
                  onClick={() =>
                    void perform(
                      () =>
                        api(`/stories/${story.id}/scenes/${scene.id}`, {
                          method: "PATCH",
                          body: JSON.stringify({ status: "ACTIVE" }),
                        }),
                      "当前场景已切换。",
                    )
                  }
                >
                  设为当前
                </button>
              )}
              {scene.status === "ACTIVE" && (
                <button
                  className="small button-link secondary"
                  type="button"
                  onClick={() =>
                    void perform(
                      () =>
                        api(`/stories/${story.id}/scenes/${scene.id}`, {
                          method: "PATCH",
                          body: JSON.stringify({ status: "COMPLETED" }),
                        }),
                      "场景已完成。",
                    )
                  }
                >
                  结束场景
                </button>
              )}
              {story.scenes.length > 1 && (
                <button
                  className="small danger"
                  type="button"
                  onClick={() => {
                    if (!window.confirm(`删除场景“${scene.title}”？`)) return;
                    void perform(
                      () =>
                        api(`/stories/${story.id}/scenes/${scene.id}`, {
                          method: "DELETE",
                        }),
                      "场景已删除，正文仍会保留。",
                    );
                  }}
                >
                  删除
                </button>
              )}
            </div>
          </article>
        ))}
      </section>
      <form className="form-stack" onSubmit={createScene}>
        <label>
          新场景标题
          <input name="title" required maxLength={160} />
        </label>
        <label>
          所属章节
          <select name="chapterId" defaultValue={activeChapter?.id ?? ""}>
            <option value="">不指定章节</option>
            {story.chapters.map((chapter) => (
              <option key={chapter.id} value={chapter.id}>
                {chapter.title}
              </option>
            ))}
          </select>
        </label>
        <label>
          地点（可选）
          <input name="location" maxLength={300} />
        </label>
        <label>
          时间（可选）
          <input name="timeLabel" maxLength={300} />
        </label>
        <fieldset>
          <legend>本场景出场角色（可选）</legend>
          <div className="button-row">
            {story.participants
              .filter((participant) => participant.status === "ACTIVE")
              .map((participant) => (
                <label className="inline-check" key={participant.id}>
                  <input
                    type="checkbox"
                    name="participants"
                    value={participant.id}
                    defaultChecked
                  />
                  {participant.character.name}
                </label>
              ))}
          </div>
        </fieldset>
        <button>进入新场景</button>
      </form>

      <h3>剧情线与伏笔</h3>
      <section className="list">
        {story.plotThreads.map((thread) => (
          <article className="feature-card" key={thread.id}>
            <span className="badge">
              优先级 {thread.priority} · {thread.status}
            </span>
            <h3>{thread.title}</h3>
            <p>{thread.description}</p>
            {thread.resolution && <small>结局：{thread.resolution}</small>}
            <div className="button-row">
              <button
                className="small"
                type="button"
                onClick={() => void editThread(thread)}
              >
                编辑
              </button>
              <button
                className="small button-link secondary"
                type="button"
                onClick={() =>
                  void perform(
                    () =>
                      api(`/stories/${story.id}/plot-threads/${thread.id}`, {
                        method: "PATCH",
                        body: JSON.stringify({
                          status: thread.status === "OPEN" ? "PAUSED" : "OPEN",
                        }),
                      }),
                    thread.status === "OPEN" ? "伏笔已暂停。" : "伏笔已恢复。",
                  )
                }
              >
                {thread.status === "OPEN" ? "暂停" : "重新开放"}
              </button>
              {thread.status !== "RESOLVED" && (
                <button
                  className="small button-link secondary"
                  type="button"
                  onClick={() => {
                    const resolution = window
                      .prompt("如何收束这条剧情线？", thread.resolution ?? "")
                      ?.trim();
                    if (!resolution) return;
                    void perform(
                      () =>
                        api(`/stories/${story.id}/plot-threads/${thread.id}`, {
                          method: "PATCH",
                          body: JSON.stringify({
                            status: "RESOLVED",
                            resolution,
                          }),
                        }),
                      "剧情线已收束。",
                    );
                  }}
                >
                  标记收束
                </button>
              )}
              <button
                className="small danger"
                type="button"
                onClick={() => {
                  if (!window.confirm(`删除剧情线“${thread.title}”？`)) return;
                  void perform(
                    () =>
                      api(`/stories/${story.id}/plot-threads/${thread.id}`, {
                        method: "DELETE",
                      }),
                    "剧情线已删除。",
                  );
                }}
              >
                删除
              </button>
            </div>
          </article>
        ))}
      </section>
      <form className="form-stack" onSubmit={createThread}>
        <label>
          伏笔 / 剧情线名称
          <input name="title" required maxLength={160} />
        </label>
        <label>
          需要持续记住的内容
          <textarea name="description" required maxLength={5000} />
        </label>
        <label>
          关联场景（可选）
          <select name="sceneId" defaultValue={activeScene?.id ?? ""}>
            <option value="">全局剧情线</option>
            {story.scenes.map((scene) => (
              <option key={scene.id} value={scene.id}>
                {scene.title}
              </option>
            ))}
          </select>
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
        <button>添加剧情线</button>
      </form>

      <div className="button-row">
        <button
          className="small"
          type="button"
          onClick={() => void createSnapshot()}
        >
          保存状态快照
        </button>
        <small>已有 {story.snapshots.length} 个快照</small>
      </div>
      {!!story.branches.length && (
        <section>
          <h3>已有分支</h3>
          <div className="button-row">
            {story.branches.map((branch) => (
              <Link
                className="button-link secondary"
                href={`/stories/${branch.id}`}
                key={branch.id}
              >
                {branch.branchLabel || branch.title}
              </Link>
            ))}
          </div>
        </section>
      )}
    </details>
  );
}
