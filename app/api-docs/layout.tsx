import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "API documentation",
  description: "Inventra API reference: payments, SMS and OTP, KYC checks and inventory endpoints, with examples.",
  alternates: { canonical: "/api-docs" },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
