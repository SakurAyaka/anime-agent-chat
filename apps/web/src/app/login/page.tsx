import Link from "next/link";
import { AuthForm } from "@/components/auth-form";
export default function LoginPage() {
  return (
    <main className="center-page">
      <div>
        <AuthForm mode="login" />
        <p className="helper">
          没有账户？<Link href="/register">注册</Link>
        </p>
      </div>
    </main>
  );
}
