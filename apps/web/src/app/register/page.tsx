import Link from "next/link";
import { AuthForm } from "@/components/auth-form";
export default function RegisterPage() {
  return (
    <main className="center-page">
      <div>
        <AuthForm mode="register" />
        <p className="helper">
          已有账户？<Link href="/login">登录</Link>
        </p>
      </div>
    </main>
  );
}
