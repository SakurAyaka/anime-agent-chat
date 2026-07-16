"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";

export function Dashboard() {
  const router = useRouter();
  const [user, setUser] = useState<{ username: string; role: string } | null>(
    null,
  );
  const [error, setError] = useState("");
  useEffect(() => {
    api<{ user: { username: string; role: string } }>("/auth/me")
      .then((result) => setUser(result.user))
      .catch((cause: Error) => setError(cause.message));
  }, []);
  async function logout() {
    try {
      await api("/auth/logout", { method: "POST" });
    } finally {
      router.replace("/login");
      router.refresh();
    }
  }
  return (
    <main className="app-shell">
      <header>
        <div>
          <p className="eyebrow">SELF-HOSTED MULTI-AGENT INSTANCE</p>
          <h1>Anime Agent Chat</h1>
        </div>
        <div>
          <span>
            {user ? `${user.username} · ${user.role}` : "正在验证登录…"}
          </span>{" "}
          {user && (
            <button
              className="small"
              type="button"
              onClick={() => void logout()}
            >
              退出登录
            </button>
          )}
        </div>
      </header>
      {error && (
        <p className="error">
          {error}，请前往<Link href="/login">登录</Link>。
        </p>
      )}
      <section className="card-grid">
        <Link className="feature-card" href="/chat">
          <h2>角色对话</h2>
          <p>使用意图分析、角色生成和一致性评估 Skills 进行流式对话。</p>
        </Link>
        <Link className="feature-card" href="/stories">
          <h2>故事工坊</h2>
          <p>按章节、场景和剧情线推进故事，可从任意段落创建独立分支。</p>
        </Link>
        <Link className="feature-card" href="/group-chats">
          <h2>多角色群聊</h2>
          <p>多个角色 Agent 独立思考，由导演选择、轮询或手动指定发言者。</p>
        </Link>
        <Link className="feature-card" href="/vision">
          <h2>看图写话</h2>
          <p>上传原图和提示词，直接交给视觉生文模型生成文本。</p>
        </Link>{" "}
        <Link className="feature-card" href="/characters">
          <h2>角色管理</h2>
          <p>创建原创或非原创角色、版本和运行时人格清单。</p>
        </Link>
        <Link className="feature-card" href="/models">
          <h2>模型配置</h2>
          <p>配置你自己的 OpenAI 兼容模型和加密 API Key。</p>
        </Link>
        {user?.role === "ADMIN" && (
          <>
            <Link className="feature-card" href="/evaluations">
              <h2>质量评估</h2>
              <p>建立回归用例，检查角色一致性并观察模型用量。</p>
            </Link>
          </>
        )}
      </section>
    </main>
  );
}
