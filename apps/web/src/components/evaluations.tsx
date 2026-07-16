"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";

interface Character {
  id: string;
  name: string;
}
interface Model {
  id: string;
  name: string;
  modelName: string;
  purpose: "TEXT" | "IMAGE";
  status: string;
}
interface Run {
  id: string;
  status: string;
  scores: { overall?: number };
  latencyMs: number;
}
interface StoryQuality {
  periodDays: number;
  totals: { runs: number; scored: number };
  averages: {
    overall: number;
    personaConsistency: number;
    plotLogic: number;
    continuity: number;
    proseQuality: number;
  };
  recent: Array<{
    id: string;
    story: {
      title: string;
      owner: { username: string };
      character: { name: string };
    };
    evaluation: { overall?: number };
    latencyMs: number;
  }>;
}
interface EvaluationCase {
  id: string;
  name: string;
  input: string;
  character: { name: string };
  runs: Run[];
}
function split(value: FormDataEntryValue | null) {
  return String(value ?? "")
    .split(/[，,\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function Evaluations() {
  const router = useRouter();
  const [authorized, setAuthorized] = useState(false);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [models, setModels] = useState<Model[]>([]);
  const [items, setItems] = useState<EvaluationCase[]>([]);
  const [modelConfigId, setModelConfigId] = useState("");
  const [storyQuality, setStoryQuality] = useState<StoryQuality | null>(null);
  const [message, setMessage] = useState("");
  const load = useCallback(
    () => api<EvaluationCase[]>("/evaluations/cases").then(setItems),
    [],
  );
  useEffect(() => {
    api<{ user: { role: string } }>("/auth/me")
      .then(async ({ user }) => {
        if (user.role !== "ADMIN") {
          router.replace("/dashboard");
          return;
        }
        setAuthorized(true);
        const [characterItems, modelItems, , quality] = await Promise.all([
          api<Character[]>("/characters"),
          api<Model[]>("/model-configs"),
          load(),
          api<StoryQuality>("/evaluations/stories"),
        ]);
        setCharacters(characterItems);
        setModels(
          modelItems.filter(
            (item) => item.status === "ACTIVE" && item.purpose === "TEXT",
          ),
        );
        setStoryQuality(quality);
      })
      .catch(() => router.replace("/login"));
  }, [load, router]);

  if (!authorized) {
    return (
      <main className="app-shell">
        <p>正在验证管理员权限…</p>
      </main>
    );
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await api("/evaluations/cases", {
        method: "POST",
        body: JSON.stringify({
          characterId: form.get("characterId"),
          name: form.get("name"),
          input: form.get("input"),
          expectations: {
            mustInclude: split(form.get("mustInclude")),
            mustNotInclude: split(form.get("mustNotInclude")),
            behavior: form.get("behavior") || undefined,
          },
        }),
      });
      event.currentTarget.reset();
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "创建失败");
    }
  }

  async function run(id: string) {
    setMessage("正在执行真实模型评估…");
    try {
      await api(`/evaluations/cases/${id}/run`, {
        method: "POST",
        body: JSON.stringify({ modelConfigId }),
      });
      setMessage("评估完成。");
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "评估失败");
    }
  }

  return (
    <main className="app-shell">
      <Link href="/dashboard">← 返回</Link>
      <h1>角色质量评估</h1>
      <form className="panel form-stack wide-panel" onSubmit={create}>
        <label>
          角色
          <select name="characterId" required>
            <option value="">请选择生文模型</option>
            {characters.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          用例名称
          <input name="name" required />
        </label>
        <label>
          测试输入
          <textarea name="input" required />
        </label>
        <div className="form-grid">
          <label>
            必须包含
            <input name="mustInclude" placeholder="逗号分隔" />
          </label>
          <label>
            禁止包含
            <input name="mustNotInclude" placeholder="逗号分隔" />
          </label>
        </div>
        <label>
          期望行为
          <textarea name="behavior" />
        </label>
        <button>创建评估用例</button>
      </form>
      <label className="panel compact-panel">
        运行模型
        <select
          value={modelConfigId}
          onChange={(event) => setModelConfigId(event.target.value)}
        >
          <option value="">请选择生文模型</option>
          {models.map((model) => (
            <option key={model.id} value={model.id}>
              {model.name} · {model.modelName}
            </option>
          ))}
        </select>
      </label>
      {message && <p className="helper">{message}</p>}
      {storyQuality && (
        <section className="panel wide-panel compact-panel">
          <h2>故事质量（近 {storyQuality.periodDays} 天）</h2>
          <p>
            运行 {storyQuality.totals.runs} 次 · 有效评分{" "}
            {storyQuality.totals.scored} 次
          </p>
          <div className="form-grid">
            <span>综合：{storyQuality.averages.overall}</span>
            <span>角色一致性：{storyQuality.averages.personaConsistency}</span>
            <span>剧情逻辑：{storyQuality.averages.plotLogic}</span>
            <span>连续性：{storyQuality.averages.continuity}</span>
            <span>文笔：{storyQuality.averages.proseQuality}</span>
          </div>
          {storyQuality.recent.slice(0, 5).map((run) => (
            <p key={run.id}>
              {run.story.title} · {run.story.character.name} ·{" "}
              {run.story.owner.username} · 评分 {run.evaluation.overall ?? "-"}{" "}
              · {run.latencyMs}ms
            </p>
          ))}
        </section>
      )}
      <section className="list">
        {items.map((item) => (
          <article className="feature-card" key={item.id}>
            <span className="badge">{item.character.name}</span>
            <h2>{item.name}</h2>
            <p>{item.input}</p>
            <button disabled={!modelConfigId} onClick={() => void run(item.id)}>
              运行评估
            </button>
            {item.runs[0] && (
              <p>
                最近结果：{item.runs[0].status} · 总分{" "}
                {item.runs[0].scores?.overall ?? "-"} · {item.runs[0].latencyMs}
                ms
              </p>
            )}
          </article>
        ))}
      </section>
    </main>
  );
}
