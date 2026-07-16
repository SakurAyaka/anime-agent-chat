"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useState } from "react";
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
  purpose: "TEXT" | "IMAGE";
  status: string;
}

interface GroupChat {
  id: string;
  title: string;
  status: "ACTIVE" | "ARCHIVED";
  speakerPolicy: "USER_SELECTED" | "ROUTER_SELECTED" | "ROUND_ROBIN";
  participants: Array<{ character: { name: string } }>;
  turns: Array<{ content: string }>;
  _count: { turns: number };
}

export function GroupChats() {
  const router = useRouter();
  const [characters, setCharacters] = useState<Character[]>([]);
  const [models, setModels] = useState<ModelConfig[]>([]);
  const [items, setItems] = useState<GroupChat[]>([]);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    try {
      const [characterItems, modelItems, groupItems] = await Promise.all([
        api<Character[]>("/characters"),
        api<ModelConfig[]>("/model-configs"),
        api<GroupChat[]>("/group-chats"),
      ]);
      setCharacters(characterItems.filter((item) => item.status === "ACTIVE"));
      setModels(
        modelItems.filter(
          (item) => item.status === "ACTIVE" && item.purpose === "TEXT",
        ),
      );
      setItems(groupItems);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "加载群聊失败");
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const characterIds = form.getAll("characterIds").map(String);
    if (characterIds.length < 2) {
      setMessage("群聊至少需要选择两个角色。");
      return;
    }
    try {
      const group = await api<{ id: string }>("/group-chats", {
        method: "POST",
        body: JSON.stringify({
          title: form.get("title") || undefined,
          worldSetting: form.get("worldSetting") || undefined,
          modelConfigId: form.get("modelConfigId"),
          speakerPolicy: form.get("speakerPolicy"),
          participants: characterIds.slice(0, 8).map((characterId, index) => ({
            characterId,
            role: index === 0 ? "PRIMARY" : "SUPPORTING",
            displayOrder: index,
          })),
        }),
      });
      router.push(`/group-chats/${group.id}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "创建群聊失败");
    }
  }

  async function rename(item: GroupChat) {
    const title = window.prompt("群聊名称", item.title)?.trim();
    if (!title || title === item.title) return;
    await api(`/group-chats/${item.id}`, {
      method: "PATCH",
      body: JSON.stringify({ title }),
    });
    await load();
  }

  async function toggleArchive(item: GroupChat) {
    await api(`/group-chats/${item.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        status: item.status === "ACTIVE" ? "ARCHIVED" : "ACTIVE",
      }),
    });
    await load();
  }

  async function remove(item: GroupChat) {
    if (!window.confirm(`永久删除群聊“${item.title}”及其全部消息？`)) return;
    await api(`/group-chats/${item.id}`, { method: "DELETE" });
    setMessage("群聊及消息已从数据库删除。");
    await load();
  }

  return (
    <main className="app-shell">
      <Link href="/dashboard">← 返回</Link>
      <h1>多角色群聊</h1>
      <p>
        每个角色 Agent 只读取自己的角色卡与已知信息，导演 Agent
        负责选择发言者，连续性 Agent 检查越权信息，最后按角色分别落库。
      </p>
      <form className="panel form-stack wide-panel" onSubmit={create}>
        <fieldset>
          <legend>群聊角色（2–8 名）</legend>
          <div className="button-row">
            {characters.map((character) => (
              <label className="inline-check" key={character.id}>
                <input
                  type="checkbox"
                  name="characterIds"
                  value={character.id}
                />
                {character.name}
              </label>
            ))}
          </div>
        </fieldset>
        <label>
          生文模型
          <select name="modelConfigId" required defaultValue="">
            <option value="" disabled>
              请选择生文模型
            </option>
            {models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.name} · {model.modelName}
              </option>
            ))}
          </select>
        </label>
        <label>
          发言策略
          <select name="speakerPolicy" defaultValue="ROUTER_SELECTED">
            <option value="ROUTER_SELECTED">导演自动选择（推荐）</option>
            <option value="ROUND_ROBIN">角色轮流发言</option>
            <option value="USER_SELECTED">每轮由用户指定</option>
          </select>
        </label>
        <label>
          群聊名称（可选）
          <input name="title" maxLength={120} />
        </label>
        <label>
          共同背景（可选）
          <textarea
            name="worldSetting"
            maxLength={5000}
            placeholder="只填写所有角色都应该知道的共同场景或世界规则"
          />
        </label>
        <button disabled={characters.length < 2 || !models.length}>
          创建群聊
        </button>
      </form>
      {message && <p className="helper">{message}</p>}
      <section className="list">
        {items.map((item) => (
          <article className="feature-card" key={item.id}>
            <span className="badge">
              {item.participants
                .map((participant) => participant.character.name)
                .join(" · ")}
            </span>
            <h2>
              <Link href={`/group-chats/${item.id}`}>{item.title}</Link>
            </h2>
            <p>{item.turns[0]?.content ?? "尚未发送消息"}</p>
            <small>
              {item._count.turns} 条消息 · {item.speakerPolicy} · {item.status}
            </small>
            <div className="button-row">
              <Link className="button-link" href={`/group-chats/${item.id}`}>
                {item.status === "ACTIVE" ? "进入群聊" : "查看记录"}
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
