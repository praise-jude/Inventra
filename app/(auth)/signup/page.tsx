import { Suspense } from "react";
import { SignupForm } from "@/components/auth/SignupForm";

export default function SignupPage() {
  return (
    <Suspense fallback={<h1 className="mb-1.5 text-2xl font-bold tracking-tight">Create your workspace</h1>}>
      <SignupForm />
    </Suspense>
  );
}
