"use client";

import Link from "next/link";

export default function ChatError({ reset }: { reset: () => void }) {
  return (
    <main className="app-shell">
      <h1>会话页加载失败</h1>
      <p className="error">页面遇到了可恢复的客户端错误，会话数据不会丢失。</p>
      <div className="button-row">
        <button type="button" onClick={reset}>
          重新加载
        </button>
        <Link href="/chat">返回会话列表</Link>
      </div>
    </main>
  );
}
