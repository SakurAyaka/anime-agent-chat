"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";

interface Character {
  id: string;
  name: string;
  summary?: string;
  type: "ORIGINAL" | "NON_ORIGINAL";
  sourceProfile?: { sourceTitle?: string; sourceType?: string };
  currentVersion: number;
  status: string;
}
interface CharacterDetail extends Character {
  versions: Array<{ profile: { identity?: { background?: string } } }>;
}

export function Characters() {
  const [items, setItems] = useState<Character[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [type, setType] = useState<"ORIGINAL" | "NON_ORIGINAL">("ORIGINAL");
  const [name, setName] = useState("");
  const [sourceTitle, setSourceTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const load = useCallback(
    () =>
      api<Character[]>("/characters")
        .then(setItems)
        .catch((error: Error) => setMessage(error.message)),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  function resetForm() {
    setEditingId(null);
    setType("ORIGINAL");
    setName("");
    setSourceTitle("");
    setNotes("");
  }

  async function edit(id: string) {
    try {
      const item = await api<CharacterDetail>(`/characters/${id}`);
      setEditingId(id);
      setType(item.type);
      setName(item.name);
      setSourceTitle(item.sourceProfile?.sourceTitle ?? "");
      setNotes(
        item.versions[0]?.profile.identity?.background?.slice(0, 2000) ?? "",
      );
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "加载角色失败");
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const profile = {
      identity: { name: name.trim(), background: notes.trim() },
      personality: { coreTraits: [], values: [], goals: [], fears: [] },
      speechStyle: { tone: "", patterns: [], forbiddenExpressions: [] },
      behaviorRules: { mustDo: [], mustNotDo: [] },
      knowledgeBoundary: { knownTopics: [], unknownTopics: [] },
      exampleDialogues: [],
    };
    const sourceProfile =
      type === "NON_ORIGINAL"
        ? {
            sourceTitle: sourceTitle.trim(),
            sourceType: "作品",
            canonCharacterName: name.trim(),
          }
        : undefined;
    setSaving(true);
    try {
      await api(editingId ? `/characters/${editingId}` : "/characters", {
        method: editingId ? "PATCH" : "POST",
        body: JSON.stringify({ type, sourceProfile, profile }),
      });
      setMessage(editingId ? "角色卡已更新并生成新版本。" : "角色已创建。");
      resetForm();
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  async function archive(id: string) {
    try {
      await api(`/characters/${id}/archive`, { method: "PATCH" });
      setMessage("角色已归档；编辑后可重新启用。");
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "归档失败");
    }
  }

  async function remove(item: Character) {
    if (
      !window.confirm(
        `永久删除角色“${item.name}”？其对话、故事、记忆和评估数据也会删除。`,
      )
    )
      return;
    try {
      await api(`/characters/${item.id}`, { method: "DELETE" });
      if (editingId === item.id) resetForm();
      setMessage("角色及其关联数据已从数据库删除。");
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "删除失败");
    }
  }

  return (
    <main className="app-shell">
      <Link href="/dashboard">← 返回</Link>
      <h1>角色管理</h1>
      <form className="panel form-stack wide-panel" onSubmit={submit}>
        <h2>{editingId ? "编辑角色卡" : "创建角色"}</h2>
        <label>
          角色类型
          <select
            value={type}
            onChange={(event) =>
              setType(event.target.value as "ORIGINAL" | "NON_ORIGINAL")
            }
          >
            <option value="ORIGINAL">原创角色</option>
            <option value="NON_ORIGINAL">非原创角色</option>
          </select>
        </label>
        {type === "NON_ORIGINAL" && (
          <label>
            来源作品
            <input
              value={sourceTitle}
              onChange={(event) => setSourceTitle(event.target.value)}
              required
            />
            <small>其他公开设定由系统联网检索，无需手动填写。</small>
          </label>
        )}
        <label>
          角色名称
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            required
          />
        </label>
        <label>
          补充设定（可选）
          <textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            maxLength={2000}
            placeholder="只写你真正在意的设定，可以留空"
          />
        </label>
        <small>信息越少，模型自由度越高；每次编辑会保留为新的角色版本。</small>
        <div className="button-row">
          <button disabled={saving}>
            {saving ? "保存中…" : editingId ? "保存修改" : "创建角色"}
          </button>
          {editingId && (
            <button
              className="button-link secondary"
              type="button"
              onClick={resetForm}
            >
              取消
            </button>
          )}
        </div>
      </form>
      {message && <p className="helper">{message}</p>}
      <section className="list">
        {items.map((item) => (
          <article className="feature-card" key={item.id}>
            <span className="badge">
              {item.type === "ORIGINAL" ? "原创" : "非原创"}
            </span>
            <h2>{item.name}</h2>
            {item.sourceProfile?.sourceTitle && (
              <p>来源：{item.sourceProfile.sourceTitle}</p>
            )}
            <small>
              版本 {item.currentVersion} · {item.status}
            </small>
            <div className="button-row">
              <button
                className="small"
                type="button"
                onClick={() => void edit(item.id)}
              >
                编辑
              </button>
              {item.status === "ACTIVE" && (
                <button
                  className="small button-link secondary"
                  type="button"
                  onClick={() => void archive(item.id)}
                >
                  归档
                </button>
              )}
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
