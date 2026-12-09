"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PrivateFocusCheckpointForm } from "@/components/admin/tabs/PrivateFocusCheckpoint";

type Profile = "pilot" | "operator";
type Invite = { routeId: string; direction: "FORWARD" | "REVERSE"; token: string; profile: Profile };
const pilotEnabled = process.env.NEXT_PUBLIC_HDMS_FOCUS_INVITE_ENABLED === "1";
const operatorEnabled = process.env.NEXT_PUBLIC_HDMS_FOCUS_OPERATOR_INVITE_ENABLED === "1";
const pathByProfile = {
  pilot: "/functions/v1/hdms-private-focus-invite",
  operator: "/functions/v1/hdms-operator-focus-invite",
} as const;

export default function FocusInvitePage() {
  const consumed = useRef(false);
  const [invite, setInvite] = useState<Invite | null>(null);
  const [status, setStatus] = useState("กำลังตรวจลิงก์");
  useEffect(() => {
    if (consumed.current) return;
    consumed.current = true;
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    window.history.replaceState(window.history.state, "", window.location.pathname);
    const routeId = fragment.get("rid") ?? "";
    const direction = fragment.get("d");
    const token = fragment.get("invite") ?? "";
    const profile: Profile | null =
      pilotEnabled && /^hfi1_[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(token) ? "pilot" :
      operatorEnabled && /^hfo1_[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(token) ? "operator" : null;
    if (profile && fragment.size === 3 && /^[\w-]{1,64}$/.test(routeId) &&
      (direction === "FORWARD" || direction === "REVERSE")) {
      setInvite({ routeId, direction, token, profile });
    } else setStatus("ลิงก์นี้ใช้ไม่ได้ กรุณาเปิดจากข้อความที่ได้รับ");
  }, []);

  const send = useCallback(async (body: unknown, signal?: AbortSignal) => {
    if (!invite || signal?.aborted) return {status:"denied"};
    try {
      const target = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
      const origin = new URL(target ?? "");
      if (origin.protocol !== "https:" || origin.origin !== target) throw Error("focus_invite_origin");
      const response = await fetch(new URL(pathByProfile[invite.profile], origin), {
        method:"POST",credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",cache:"no-store",signal,
        headers:{"Content-Type":"application/json",Authorization:"Bearer "+invite.token},body:JSON.stringify(body),
      });
      const result = /\bno-store\b/i.test(response.headers.get("Cache-Control") ?? "") ? await response.json() : null;
      if (!signal?.aborted) {
        if (result?.status === "ready") setStatus("");
        else if (result?.status === "denied") setStatus("ลิงก์นี้หมดอายุ ถูกเพิกถอน หรือใช้ไม่ได้กับทิศนี้");
        else if (!result || result.status === "unavailable") setStatus("เปิดข้อมูลไม่ได้ กรุณาลองจากลิงก์เดิมอีกครั้ง");
      }
      return result ?? {status:"unavailable"};
    } catch {
      if (!signal?.aborted) setStatus("เปิดข้อมูลไม่ได้ กรุณาลองจากลิงก์เดิมอีกครั้ง");
      return {status:"unavailable"};
    }
  }, [invite]);

  return <main className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4">
    <h1 className="text-xl font-semibold">บันทึกหมุดทางเลี่ยง</h1>
    {status && <p role="status">{status}</p>}
    {invite && <PrivateFocusCheckpointForm routeId={invite.routeId} direction={invite.direction} send={send}/>}
  </main>;
}
