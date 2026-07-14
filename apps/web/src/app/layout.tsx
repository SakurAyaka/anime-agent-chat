import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Anime Agent Chat",
  description: "原创与非原创角色多 Agent 对话系统",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
