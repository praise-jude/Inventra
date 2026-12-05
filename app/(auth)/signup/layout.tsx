import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Sign up free",
  description: "Create a free Inventra account: inventory, POS and sales for your business. No card needed.",
  alternates: { canonical: "/signup" },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
