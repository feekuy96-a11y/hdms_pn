import type { ReactNode } from "react";
import "@/app/globals.css";
import "@/app/hdms-theme.css";
import { QueryProvider } from "@/components/providers/QueryProvider";

export const metadata = { title: "HDMS ปัตตานี · ฟอร์มทางเลี่ยงส่วนตัว", robots: { index: false, follow: false } };

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="th"><body><QueryProvider>{children}</QueryProvider></body></html>;
}
