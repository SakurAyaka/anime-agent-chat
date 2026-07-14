"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";

interface Character {
  id: string;
  name: string;
  status: string;
}
interface ModelConfig {
  id: string;
  name: string;
  modelName: string;
  status: string;
  purpose: "TEXT" | "IMAGE";
}
interface Story {
  id: string;
  title: string;
  premise: string;
  status: "ACTIVE" | "ARCHIVED";
  character: { name: string };
  participants?: Array<{ character: { name: string }; role: string }>;
  modelConfig: { name: string };
  turns: Array<{ content: string }>;
}

export function Stories() {
  const router = useRouter();
  const [characters, setCharacters] = useState<Character[]>([]);
  const [models, setModels] = useState<ModelConfig[]>([]);
  const [items, setItems] = useState<Story[]>([]);
  const [message, setMessage] = useState("");
  const load = useCallback(async () => {
    try {
      const [characterItems, modelItems, stories] = await Promise.all([
        api<Character[]>("/characters"),
        api<ModelConfig[]>("/model-configs"),
        api<Story[]>("/stories"),
      ]);
      setCharacters(characterItems.filter((item) => item.status === "ACTIVE"));
      setModels(
        modelItems.filter(
          (item) => item.status === "ACTIVE" && item.purpose === "TEXT",
        ),
      );
      setItems(stories);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "加载失败");
    }
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const primaryCharacterId = String(form.get("characterId") ?? "");
      const supportingCharacterIds = form
        .getAll("supportingCharacterIds")
        .map(String)
        .filter((characterId) => characterId !== primaryCharacterId);
      const story = await api<{ id: string }>("/stories", {
        method: "POST",
        body: JSON.stringify({
          characterId: primaryCharacterId,
          participants: [
            {
              characterId: primaryCharacterId,
              role: "PRIMARY",
              displayOrder: 0,
            },
            ...supportingCharacterIds.map((characterId, index) => ({
              characterId,
              role: "SUPPORTING",
              displayOrder: index + 1,
            })),
          ],
          modelConfigId: form.get("modelConfigId"),
          title: form.get("title") || undefined,
          premise: form.get("premise"),
          worldSetting: form.get("worldSetting") || undefined,
          style: form.get("style") || undefined,
        }),
      });
      router.push(`/stories/${story.id}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "创建故事失败");
    }
  }

  async function rename(item: Story) {
    const title = window.prompt("新的故事标题", item.title)?.trim();
    if (!title || title === item.title) return;
    await api(`/stories/${item.id}`, {
      method: "PATCH",
      body: JSON.stringify({ title }),
    });
    await load();
  }

  async function toggleArchive(item: Story) {
    await api(`/stories/${item.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        status: item.status === "ACTIVE" ? "ARCHIVED" : "ACTIVE",
      }),
    });
    await load();
  }

  async function remove(item: Story) {
    if (!window.confirm(`永久删除故事“${item.title}”及其全部正文？`)) return;
    await api(`/stories/${item.id}`, { method: "DELETE" });
    setMessage("故事已从数据库删除。");
    await load();
  }

  return (
    <main className="app-shell">
      <Link href="/dashboard">← 返回</Link>
      <h1>故事工坊</h1>
      <p>像酒馆一样先设定舞台与角色，再通过指令逐段推进、编辑或重生成故事。</p>
      <form className="panel form-stack wide-panel" onSubmit={create}>
        <label>
          主角
          <select name="characterId" required>
            <option value="">请选择角色</option>
            {characters.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <fieldset>
          <legend>配角（可多选，最多再选 7 名）</legend>
          <div className="button-row">
            {characters.map((item) => (
              <label key={item.id} className="inline-check">
                <input
                  type="checkbox"
                  name="supportingCharacterIds"
                  value={item.id}
                />
                {item.name}
              </label>
            ))}
          </div>
          <small>如果同时勾选了主角，系统会自动去重。</small>
        </fieldset>
        <label>
          模型配置
          <select name="modelConfigId" required defaultValue="">
            <option value="" disabled>
              请选择生文模型
            </option>
            {models.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · {item.modelName}
              </option>
            ))}
          </select>
        </label>
        <label>
          故事标题（可选）
          <input name="title" />
        </label>
        <label>
          故事前提 / 开场设想
          <textarea
            name="premise"
            required
            maxLength={5000}
            placeholder="例如：雨夜，角色在废弃车站醒来，必须在天亮前找到失踪的同伴。"
          />
        </label>
        <label>
          世界设定（可选）
          <textarea
            name="worldSetting"
            maxLength={5000}
            placeholder="只写影响故事的规则、地点和时代背景"
          />
        </label>
        <label>
          文风（可选）
          <input
            name="style"
            maxLength={500}
            placeholder="例如：轻小说、克制悬疑、第一人称"
          />
        </label>
        <button disabled={!characters.length || !models.length}>
          创建并进入故事
        </button>
      </form>
      {message && <p className="helper">{message}</p>}
      <section className="list">
        {items.map((item) => (
          <article className="feature-card" key={item.id}>
            <span className="badge">
              {item.participants
                ?.map((participant) => participant.character.name)
                .join(" · ") || item.character.name}
            </span>
            <h2>
              <Link href={`/stories/${item.id}`}>{item.title}</Link>
            </h2>
            <p>{item.turns[0]?.content ?? item.premise}</p>
            <small>
              {item.modelConfig.name} · {item.status}
            </small>
            <div className="button-row">
              <Link className="button-link" href={`/stories/${item.id}`}>
                {item.status === "ACTIVE" ? "继续故事" : "查看故事"}
              </Link>
              <button
                className="small"
                type="button"
                onClick={() => void rename(item)}
              >
                重命名
              </button>
              <button
                className="small button-link secondary"
                type="button"
                onClick={() => void toggleArchive(item)}
              >
                {item.status === "ACTIVE" ? "归档" : "恢复"}
              </button>
              <button
                className="small danger"
                type="button"
                onClick={() => void remove(item)}
              >
                删除
              </button>
            </div>
          </article>
        ))}
      </section>
    </main>
  );
}
