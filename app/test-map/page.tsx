import type { Metadata } from "next";
import { SharedSplitTestWorkspace } from "@/components/admin/tabs/SharedSplitTestWorkspace";

export const metadata: Metadata = {
  title: "แผนที่ชุดทดสอบทางเลี่ยง",
  robots: { index: false, follow: false },
};

export default function TestMapPage() {
  const host = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (process.env.NEXT_PUBLIC_HDMS_SPLIT_TEST_HOSTED !== "1" || !host) {
    return <p role="alert">ไม่สามารถเปิดหน้าดูผลชุดนี้ได้</p>;
  }
  const url = new URL("/functions/v1/hdms-split-test-workspace", host);
  url.searchParams.set("view", "map");
  return <SharedSplitTestWorkspace endpoint={url.toString()} viewOnly />;
}
