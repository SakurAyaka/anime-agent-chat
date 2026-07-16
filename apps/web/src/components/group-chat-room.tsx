"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";

interface Participant {
  id: string;
  status: "ACTIVE" | "PAUSED" | "LEFT";
  character: { id: string; name: string };
  modelConfig?: { name: string; modelName: string } | null;
}

interface GroupTurn {
  id: string;
  role: "USER" | "CHARACTER";
  content: string;
  speakerParticipant?: {
    id: string;
    character: { id: string; name: string };
  } | null;
}

interface GroupChat {
  id: string;
  title: string;
  status: "ACTIVE" | "ARCHIVED";
  speakerPolicy: "USER_SELECTED" | "ROUTER_SELECTED" | "ROUND_ROBIN";
  modelConfig: { name: string; modelName: string };
  participants: Participant[];
  turns: GroupTurn[];
}

export function GroupChatRoom({ id }: { id: string }) {
  const [group, setGroup] = useState<GroupChat | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const result = await api<GroupChat>(`/group-chats/${id}`);
      setGroup(result);
      setSelected((current) =>
        current.filter((participantId) =>
          result.participants.some(
            (participant) =>
              participant.id === participantId &&
              participant.status === "ACTIVE",
          ),
        ),
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "加载群聊失败");
    }
  }, [id]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!group || sending) return;
    const target = event.currentTarget;
    const content = String(new FormData(target).get("content") ?? "").trim();
    if (!content) return;
    if (group.speakerPolicy === "USER_SELECTED" && !selected.length) {
      setNotice("当前策略要求至少指定一名本轮发言角色。");
      return;
    }
    setSending(true);
    setNotice("导演 Agent 正在选择角色；每个角色 Agent 将独立生成提案……");
    try {
      await api(`/group-chats/${id}/messages`, {
        method: "POST",
        body: JSON.stringify({
          content,
          requestedParticipantIds: selected,
        }),
      });
      target.reset();
      if (group.speakerPolicy !== "USER_SELECTED") setSelected([]);
      setNotice("角色回复已完成，并通过连续性检查。");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "群聊回复失败");
      await load();
    } finally {
      setSending(false);
    }
  }

  async function updatePolicy(policy: GroupChat["speakerPolicy"]) {
    try {
      await api(`/group-chats/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ speakerPolicy: policy }),
      });
      setSelected([]);
      setNotice("发言策略已更新。 ");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "更新策略失败");
    }
  }

  async function toggleParticipant(participant: Participant) {
    try {
      await api(`/group-chats/${id}/participants/${participant.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          status: participant.status === "ACTIVE" ? "PAUSED" : "ACTIVE",
        }),
      });
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "更新角色失败");
    }
  }

  async function resume() {
    await api(`/group-chats/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "ACTIVE" }),
    });
    await load();
  }

  return (
    <main className="app-shell">
      <Link href="/group-chats">← 群聊列表</Link>
      <h1>{group?.title ?? "加载中…"}</h1>
      {group?.status === "ARCHIVED" && (
        <section className="panel compact-panel">
          <p>该群聊已归档，记录仍然保留。</p>
          <button type="button" onClick={() => void resume()}>
            恢复群聊
          </button>
        </section>
      )}
      {group && (
        <details className="panel compact-panel">
          <summary>角色与发言策略</summary>
          <label>
            发言策略
            <select
              value={group.speakerPolicy}
              onChange={(event) =>
                void updatePolicy(
                  event.target.value as GroupChat["speakerPolicy"],
                )
              }
              disabled={sending}
            >
              <option value="ROUTER_SELECTED">导演自动选择</option>
              <option value="ROUND_ROBIN">轮流发言</option>
              <option value="USER_SELECTED">每轮用户指定</option>
            </select>
          </label>
          <section className="list">
            {group.participants.map((participant) => (
              <article className="feature-card" key={participant.id}>
                <span className="badge">{participant.status}</span>
                <h3>{participant.character.name}</h3>
                <small>
                  {participant.modelConfig
                    ? `专用模型：${participant.modelConfig.name}`
                    : `群聊模型：${group.modelConfig.name}`}
                </small>
                <button
                  className="small button-link secondary"
                  type="button"
                  disabled={sending}
                  onClick={() => void toggleParticipant(participant)}
                >
                  {participant.status === "ACTIVE" ? "暂停发言" : "恢复发言"}
                </button>
              </article>
            ))}
          </section>
        </details>
      )}

      <section className="story-flow">
        {group?.turns.map((turn) => (
          <article
            className={
              turn.role === "USER" ? "story-instruction" : "story-passage"
            }
            key={turn.id}
          >
            <strong>
              {turn.role === "USER"
                ? "你"
                : (turn.speakerParticipant?.character.name ?? "角色")}
            </strong>
            <p>{turn.content}</p>
          </article>
        ))}
        {group && !group.turns.length && (
          <article className="story-premise">
            <strong>群聊已建立</strong>
            <p>发送第一条消息后，角色会按照当前发言策略独立回应。</p>
          </article>
        )}
      </section>

      <section className="panel wide-panel composer">
        {notice && <p className="helper left">{notice}</p>}
        {group && (
          <fieldset>
            <legend>
              {group.speakerPolicy === "USER_SELECTED"
                ? "指定本轮发言角色（必选）"
                : "临时指定发言角色（可选；不选则按策略）"}
            </legend>
            <div className="button-row">
              {group.participants
                .filter((participant) => participant.status === "ACTIVE")
                .map((participant) => (
                  <label className="inline-check" key={participant.id}>
                    <input
                      type="checkbox"
                      checked={selected.includes(participant.id)}
                      disabled={sending}
                      onChange={(event) =>
                        setSelected((current) =>
                          event.target.checked
                            ? [...new Set([...current, participant.id])].slice(
                                0,
                                4,
                              )
                            : current.filter((item) => item !== participant.id),
                        )
                      }
                    />
                    {participant.character.name}
                  </label>
                ))}
            </div>
          </fieldset>
        )}
        <form onSubmit={send}>
          <textarea
            name="content"
            required
            maxLength={12000}
            placeholder="向群聊发送消息，或描述希望角色讨论的事情。"
          />
          <button disabled={sending || group?.status !== "ACTIVE"}>
            {sending ? "角色正在回应……" : "发送"}
          </button>
        </form>
      </section>
    </main>
  );
}
