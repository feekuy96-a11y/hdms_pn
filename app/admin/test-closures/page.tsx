import { notFound } from "next/navigation";
import { ClosureSandbox } from "@/components/closure/ClosureSandbox";

export default function ClosureSandboxPage() {
  if (process.env.NEXT_PUBLIC_HDMS_CLOSURE_SANDBOX !== "1") notFound();
  return <ClosureSandbox />;
}
