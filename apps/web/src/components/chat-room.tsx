"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { api, streamApi } from "@/lib/api";

interface Message {
  id: string;
  role: "USER" | "ASSISTANT" | "SYSTEM";
  content: string;
  status: string;
}
interface Conversation {
  id: string;
  title: string;
  character: { id: string; name: string; type: string };
  modelConfig: { name: string; modelName: string };
  messages: Message[];
}

export function ChatRoom({ id }: { id: string }) {
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [generating, setGenerating] = useState(false);
  const [notice, setNotice] = useState("");
  const [evaluation, setEvaluation] = useState<Record<string, unknown> | null>(
    null,
  );
  const bottom = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => {
    try {
      const result = await api<Conversation>(`/conversations/${id}`);
      if (
        !result ||
        !result.character ||
        !result.modelConfig ||
        !Array.isArray(result.messages)
      ) {
        throw new Error("会话数据不完整，请返回会话列表重试。");
      }
      setConversation(result);
      setMessages(result.messages);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "加载会话失败");
    }
  }, [id]);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  useEffect(() => {
    const target = bottom.current;
    if (!target || typeof target.scrollIntoView !== "function") return;
    try {
      target.scrollIntoView({ behavior: "smooth" });
    } catch {
      // Some embedded browsers do not implement smooth scrolling.
    }
  }, [messages]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (generating) return;
    const target = event.currentTarget;
    const form = new FormData(target);
    const content = String(form.get("content") ?? "").trim();
    if (!content) return;
    const userId = `local-user-${crypto.randomUUID()}`;
    const assistantId = `local-assistant-${crypto.randomUUID()}`;
    setMessages((items) => [
      ...items,
      { id: userId, role: "USER", content, status: "COMPLETED" },
      { id: assistantId, role: "ASSISTANT", content: "", status: "STREAMING" },
    ]);
    target.reset();
    setGenerating(true);
    setNotice("意图分析 Skill 正在处理…");
    setEvaluation(null);
    try {
      await streamApi(
        `/conversations/${id}/messages`,
        { content, clientRequestId: crypto.randomUUID() },
        (type, data) => {
          if (type === "meta") setNotice("角色生成 Skill 正在流式回复…");
          if (type === "chunk") {
            const chunk = (data as { content: string }).content;
            setMessages((items) =>
              items.map((item) =>
                item.id === assistantId
                  ? { ...item, content: item.content + chunk }
                  : item,
              ),
            );
          }
          if (type === "repair") {
            const repaired = (data as { content: string }).content;
            setNotice("Repair Agent 已修复一致性问题，正在复核…");
            setMessages((items) =>
              items.map((item) =>
                item.id === assistantId ? { ...item, content: repaired } : item,
              ),
            );
          }
          if (type === "evaluation") {
            setNotice("一致性评估 Skill 已完成。");
            setEvaluation(data as Record<string, unknown>);
          }
          if (type === "done") setNotice("回复与 Agent 追踪已保存。");
        },
      );
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "生成失败");
      setMessages((items) =>
        items.map((item) =>
          item.id === assistantId ? { ...item, status: "FAILED" } : item,
        ),
      );
    } finally {
      setGenerating(false);
    }
  }

  async function cancel() {
    await api(`/conversations/${id}/cancel`, { method: "POST" });
    setNotice("已请求停止生成。");
  }

  return (
    <main className="chat-shell">
      <header className="chat-header">
        <div>
          <Link href="/chat">← 会话列表</Link>
          <h1>{conversation?.title ?? "加载中…"}</h1>
          <small>
            {conversation?.character.name} ·{" "}
            {conversation?.modelConfig.modelName}
          </small>
        </div>
      </header>
      <section className="messages">
        {messages
          .filter((message) => message.role !== "SYSTEM")
          .map((message) => (
            <article
              className={`message ${message.role === "USER" ? "user-message" : "assistant-message"}`}
              key={message.id}
            >
              <strong>
                {message.role === "USER" ? "你" : conversation?.character.name}
              </strong>
              <p>
                {message.content ||
                  (message.status === "STREAMING" ? "…" : "生成失败")}
              </p>
            </article>
          ))}
        <div ref={bottom} />
      </section>
      <footer className="composer">
        {notice && <p className="helper left">{notice}</p>}
        {evaluation &&
          typeof evaluation === "object" &&
          !("unavailable" in evaluation) && (
            <small>一致性评分：{String(evaluation.overall ?? "-")}</small>
          )}
        <form onSubmit={send}>
          <textarea
            name="content"
            placeholder="输入你想对角色说的话…"
            required
          />
          <div className="button-row">
            <button disabled={generating || !conversation}>
              {generating ? "生成中…" : "发送"}
            </button>
            {generating && (
              <button
                className="danger"
                type="button"
                onClick={() => void cancel()}
              >
                停止
              </button>
            )}
          </div>
        </form>
      </footer>
    </main>
  );
}
