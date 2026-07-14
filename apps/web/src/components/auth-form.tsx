"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";

export function AuthForm({ mode }: { mode: "setup" | "login" | "register" }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    const form = new FormData(event.currentTarget);
    const body = {
      username: String(form.get("username") ?? ""),
      password: String(form.get("password") ?? ""),
      displayName: String(form.get("displayName") ?? "") || undefined,
    };
    try {
      const path = mode === "setup" ? "/instance/bootstrap" : `/auth/${mode}`;
      await api(path, { method: "POST", body: JSON.stringify(body) });
      router.push("/dashboard");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "操作失败");
    } finally {
      setLoading(false);
    }
  }

  const title =
    mode === "setup"
      ? "创建实例管理员"
      : mode === "login"
        ? "登录"
        : "注册账户";
  return (
    <form onSubmit={submit} className="panel form-stack">
      <h1>{title}</h1>
      <label>
        用户名
        <input name="username" minLength={3} maxLength={32} required />
      </label>
      {mode !== "login" && (
        <label>
          显示名称（可选）
          <input name="displayName" maxLength={64} />
        </label>
      )}
      <label>
        密码
        <input
          name="password"
          type="password"
          minLength={10}
          maxLength={128}
          required
        />
      </label>
      {error && <p className="error">{error}</p>}
      <button disabled={loading}>{loading ? "处理中…" : title}</button>
    </form>
  );
}
