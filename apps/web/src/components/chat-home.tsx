"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";

interface Character {
  id: string;
  name: string;
  type: string;
  status: string;
}
interface ModelConfig {
  id: string;
  name: string;
  modelName: string;
  status: string;
  purpose: "TEXT" | "IMAGE";
}
interface Conversation {
  id: string;
  title: string;
  status: "ACTIVE" | "ARCHIVED";
  updatedAt: string;
  character: { name: string; type: string };
  modelConfig: { name: string; modelName: string };
  messages: Array<{ content: string }>;
}

export function ChatHome() {
  const router = useRouter();
  const [characters, setCharacters] = useState<Character[]>([]);
  const [models, setModels] = useState<ModelConfig[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [message, setMessage] = useState("");
  const load = useCallback(async () => {
    try {
      const [characterItems, modelItems, conversationItems] = await Promise.all(
        [
          api<Character[]>("/characters"),
          api<ModelConfig[]>("/model-configs"),
          api<Conversation[]>("/conversations"),
        ],
      );
      setCharacters(characterItems.filter((item) => item.status === "ACTIVE"));
      setModels(
        modelItems.filter(
          (item) => item.status === "ACTIVE" && item.purpose === "TEXT",
        ),
      );
      setConversations(conversationItems);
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
      const conversation = await api<{ id: string }>("/conversations", {
        method: "POST",
        body: JSON.stringify({
          characterId: form.get("characterId"),
          modelConfigId: form.get("modelConfigId"),
          title: form.get("title") || undefined,
        }),
      });
      router.push(`/chat/${conversation.id}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "创建会话失败");
    }
  }

  async function rename(item: Conversation) {
    const title = window.prompt("新的会话标题", item.title)?.trim();
    if (!title || title === item.title) return;
    try {
      await api(`/conversations/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ title }),
      });
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "重命名失败");
    }
  }

  async function toggleArchive(item: Conversation) {
    try {
      await api(`/conversations/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          status: item.status === "ACTIVE" ? "ARCHIVED" : "ACTIVE",
        }),
      });
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "更新失败");
    }
  }

  async function remove(item: Conversation) {
    if (!window.confirm(`永久删除会话“${item.title}”及全部消息记录？`)) return;
    try {
      await api(`/conversations/${item.id}`, { method: "DELETE" });
      setMessage("对话历史及关联数据已从数据库删除。");
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "删除失败");
    }
  }

  return (
    <main className="app-shell">
      <Link href="/dashboard">← 返回</Link>
      <h1>角色对话</h1>
      <form className="panel form-stack" onSubmit={create}>
        <label>
          角色
          <select name="characterId" required>
            <option value="">请选择</option>
            {characters.map((character) => (
              <option key={character.id} value={character.id}>
                {character.name} ·{" "}
                {character.type === "ORIGINAL" ? "原创" : "非原创"}
              </option>
            ))}
          </select>
        </label>
        <label>
          模型配置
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
          会话标题（可选）
          <input name="title" />
        </label>
        <button disabled={!characters.length || !models.length}>
          创建会话
        </button>
        {!characters.length && <small>请先创建角色。</small>}
        {!models.length && <small>请先保存可用模型配置。</small>}
      </form>
      {message && <p className="helper">{message}</p>}
      <section className="list">
        {conversations.map((conversation) => (
          <article className="feature-card" key={conversation.id}>
            <span className="badge">{conversation.character.name}</span>
            <h2>
              <Link href={`/chat/${conversation.id}`}>
                {conversation.title}
              </Link>
            </h2>
            <p>{conversation.messages[0]?.content ?? "尚未开始对话"}</p>
            <small>
              {conversation.modelConfig.name} · {conversation.status}
            </small>
            <div className="button-row">
              <button
                className="small"
                type="button"
                onClick={() => void rename(conversation)}
              >
                重命名
              </button>
              <button
                className="small button-link secondary"
                type="button"
                onClick={() => void toggleArchive(conversation)}
              >
                {conversation.status === "ACTIVE" ? "归档" : "恢复"}
              </button>
              <button
                className="small danger"
                type="button"
                onClick={() => void remove(conversation)}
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
