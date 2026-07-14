import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl items-center px-6 py-16">
      <section className="w-full rounded-3xl border border-violet-300/15 bg-black/30 p-8 shadow-2xl backdrop-blur md:p-14">
        <p className="mb-3 text-sm tracking-[0.24em] text-violet-300">
          P0 ENGINEERING BASELINE
        </p>
        <h1 className="text-4xl font-semibold tracking-tight md:text-6xl">
          Anime Agent Chat
        </h1>
        <p className="mt-6 max-w-2xl text-lg leading-8 text-zinc-300">
          原创二次元角色单角色对话系统。当前已建立前后端、数据库、缓存与共享契约基础。
        </p>
        <div className="mt-10 grid gap-4 md:grid-cols-3">
          {["Next.js Web", "NestJS API", "PostgreSQL + Redis"].map((item) => (
            <div
              key={item}
              className="rounded-2xl border border-white/10 bg-white/5 p-5 text-zinc-200"
            >
              {item}
            </div>
          ))}
        </div>
        <div className="mt-8 flex gap-4">
          <Link className="button-link" href="/setup">
            首次初始化
          </Link>
          <Link className="button-link secondary" href="/login">
            登录
          </Link>
        </div>
      </section>
    </main>
  );
}
