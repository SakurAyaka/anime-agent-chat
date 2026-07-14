"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { api, uploadApi } from "@/lib/api";

interface ModelConfig {
  id: string;
  name: string;
  purpose: "TEXT" | "IMAGE";
  modelName: string;
  status: string;
}

interface VisionResult {
  content: string;
  modelName: string;
  usage: {
    inputTokens: number;
    outputTokens: number;
    latencyMs: number;
  };
  skill: string;
}

export function VisionWriter() {
  const [models, setModels] = useState<ModelConfig[]>([]);
  const [preview, setPreview] = useState("");
  const [result, setResult] = useState<VisionResult | null>(null);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api<ModelConfig[]>("/model-configs")
      .then((items) =>
        setModels(
          items.filter(
            (item) => item.purpose === "TEXT" && item.status === "ACTIVE",
          ),
        ),
      )
      .catch((error: Error) => setMessage(error.message));
  }, []);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  function selectImage(file?: File) {
    if (preview) URL.revokeObjectURL(preview);
    setPreview(file ? URL.createObjectURL(file) : "");
    setResult(null);
    setMessage("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setMessage("正在调用视觉模型……");
    setResult(null);
    try {
      const body = new FormData(event.currentTarget);
      const response = await uploadApi<VisionResult>("/vision/describe", body);
      setResult(response);
      setMessage("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "看图写话失败。");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="app-shell">
      <Link href="/dashboard">← 返回</Link>
      <header>
        <div>
          <p className="eyebrow">P7.3 · IMAGE TO TEXT</p>
          <h1>看图写话</h1>
          <p className="helper left">
            系统只把你上传的原图和原始 prompt
            交给模型，不添加角色、故事或写作约束。
          </p>
        </div>
      </header>

      <form className="panel wide-panel form-stack" onSubmit={submit}>
        <label>
          视觉生文模型
          <select name="modelConfigId" required defaultValue="">
            <option value="" disabled>
              请选择支持图片输入的模型
            </option>
            {models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.name} · {model.modelName}
              </option>
            ))}
          </select>
        </label>
        {models.length === 0 && (
          <p className="error">
            尚无生文模型配置。请先前往<Link href="/models">模型配置</Link>
            添加支持视觉理解的模型。
          </p>
        )}
        <label>
          原图（PNG、JPEG、WebP 或 GIF，最大 10MB）
          <input
            name="image"
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            required
            onChange={(event) => selectImage(event.target.files?.[0])}
          />
        </label>
        {preview && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            className="vision-preview"
            src={preview}
            alt="待识别的原图预览"
          />
        )}
        <label>
          Prompt
          <textarea
            name="prompt"
            required
            maxLength={12000}
            placeholder="例如：根据这张图片写一段故事。"
          />
        </label>
        <button disabled={loading || models.length === 0}>
          {loading ? "生成中……" : "开始看图写话"}
        </button>
      </form>

      {message && <p className={result ? "helper" : "error"}>{message}</p>}
      {result && (
        <section className="panel wide-panel compact-panel">
          <span className="badge">{result.modelName}</span>
          <h2>模型输出</h2>
          <div className="vision-result">{result.content}</div>
          <p className="helper left">
            {result.usage.latencyMs} ms · 输入 {result.usage.inputTokens} tokens
            · 输出 {result.usage.outputTokens} tokens
          </p>
        </section>
      )}
    </main>
  );
}
