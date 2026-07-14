"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";

interface Config {
  id: string;
  name: string;
  purpose: "TEXT" | "IMAGE";
  baseUrl: string;
  modelName: string;
  apiKeyHint: string;
  status: string;
}

export function ModelConfigs() {
  const [items, setItems] = useState<Config[]>([]);
  const [message, setMessage] = useState("");
  const load = useCallback(
    () =>
      api<Config[]>("/model-configs")
        .then(setItems)
        .catch((error: Error) => setMessage(error.message)),
    [],
  );

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    setMessage("正在保存配置……");
    try {
      await api("/model-configs", {
        method: "POST",
        body: JSON.stringify({
          purpose: form.get("purpose"),
          name: form.get("name"),
          baseUrl: form.get("baseUrl"),
          modelName: form.get("modelName"),
          apiKey: form.get("apiKey"),
          timeoutMs: 60000,
        }),
      });
      target.reset();
      setMessage("模型配置已直接保存，不会发起验证请求。");
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "保存失败");
    }
  }

  async function remove(item: Config) {
    if (
      !window.confirm(
        `删除模型配置“${item.name}”？已被会话或故事使用的配置不能删除。`,
      )
    )
      return;
    try {
      await api(`/model-configs/${item.id}`, { method: "DELETE" });
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "删除失败");
    }
  }

  return (
    <main className="app-shell">
      <Link href="/dashboard">← 返回</Link>
      <h1>模型配置</h1>
      <p>
        生文与生图是两类独立配置。生文支持 OpenAI 兼容格式，也支持
        Qwen/DashScope 原生 /api/v1；可以分别填写 Base URL、模型名和 API Key。
        系统没有默认模型，创建会话、故事或图片时都必须明确选择。
      </p>
      <form className="panel form-stack" onSubmit={submit}>
        <label>
          模型用途
          <select name="purpose" required defaultValue="">
            <option value="" disabled>
              请选择用途
            </option>
            <option value="TEXT">
              生文模型（Chat Completions，可配置视觉模型）
            </option>
            <option value="IMAGE">
              生图模型（Images Generations / Edits）
            </option>
          </select>
        </label>
        <label>
          配置名称
          <input name="name" required />
        </label>
        <label>
          模型 Base URL
          <input
            name="baseUrl"
            type="url"
            placeholder="https://api.example.com/v1"
            required
          />
        </label>
        <label>
          模型名称
          <input name="modelName" required />
        </label>
        <label>
          API Key
          <input name="apiKey" type="password" required />
        </label>
        <button>直接保存配置</button>
      </form>
      {message && <p className="helper">{message}</p>}
      <section className="list">
        {items.map((item) => (
          <article className="feature-card" key={item.id}>
            <span className="badge">
              {item.purpose === "TEXT" ? "生文" : "生图"}
            </span>
            <h2>{item.name}</h2>
            <p>{item.modelName}</p>
            <p>{item.baseUrl}</p>
            <small>
              {item.apiKeyHint} · {item.status}
            </small>
            <div className="button-row">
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
