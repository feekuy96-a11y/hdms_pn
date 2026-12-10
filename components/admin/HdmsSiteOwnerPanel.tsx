"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { invokeHdms } from "@/lib/hdms-api";

const ownerRedirect = "https://feekuy96-a11y.github.io/hdms_pn/admin/";

export function HdmsSiteOwnerPanel({ onOwnerChange }: { onOwnerChange?: (owner: boolean) => void } = {}) {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"loading" | "owner" | "signed-out" | "other">("loading");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const client = createClient();
    let current = 0;
    let disposed = false;
    let verifiedUserId: string | undefined;
    const clearOwner = () => { verifiedUserId = undefined; onOwnerChange?.(false); };
    async function refresh() {
      const id = ++current;
      const active = () => !disposed && id === current;
      try {
        const { data, error } = await client.auth.getSession();
        if (!active()) return;
        if (error) throw error;
        if (!data.session) { clearOwner(); return setStatus("signed-out"); }
        const result = await invokeHdms<{ owner: boolean }>("getSiteOwnerRouteStatusAction", []);
        if (active()) {
          if (result.owner === true) { verifiedUserId = data.session.user.id; onOwnerChange?.(true); }
          else clearOwner();
          setStatus(result.owner === true ? "owner" : "other");
        }
      } catch {
        if (active()) { clearOwner(); setStatus("other"); }
      }
    }
    let scheduled: ReturnType<typeof setTimeout> | undefined;
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      current++;
      if (verifiedUserId && session?.user?.id !== verifiedUserId) clearOwner();
      // Keep calls requiring the SDK's session lock out of its auth callback.
      clearTimeout(scheduled);
      scheduled = setTimeout(() => { void refresh(); }, 0);
    });
    void refresh();
    return () => { disposed = true; clearTimeout(scheduled); subscription.unsubscribe(); };
  }, [onOwnerChange]);

  async function requestEmail() {
    setBusy(true);
    setNotice("");
    try {
      const { error } = await createClient().auth.signInWithOtp({
        email: email.trim(), options: { shouldCreateUser: false, emailRedirectTo: ownerRedirect },
      });
      if (error) throw error;
      setNotice("เปิดลิงก์ยืนยันที่ได้รับจากอีเมลในเบราว์เซอร์นี้");
    } catch {
      setNotice("ส่งลิงก์ยืนยันไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    try {
      const { error } = await createClient().auth.signOut();
      if (error) throw error;
      onOwnerChange?.(false);
      setStatus("signed-out");
      setNotice("ออกจากบัญชีเจ้าของแล้ว");
    } catch {
      setNotice("ออกจากบัญชีไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="border-b border-surface bg-surface-panel px-3 py-2" aria-label="บัญชีเจ้าของ">
      <summary className="cursor-pointer font-medium">บัญชีเจ้าของ</summary>
      {status === "loading" && <p role="status">กำลังตรวจบัญชี</p>}
      {status === "signed-out" && (
        <form className="flex flex-wrap items-end gap-2 py-2" onSubmit={event => { event.preventDefault(); if (!busy) void requestEmail(); }}>
          <label className="grid gap-1">อีเมลบัญชีเจ้าของ
            <input className="rounded border border-surface bg-surface-canvas p-2" type="email" autoComplete="email" value={email} required onChange={event => setEmail(event.target.value)} />
          </label>
          <button type="submit" className="rounded border border-surface px-3 py-2" disabled={busy}>ส่งลิงก์ยืนยัน</button>
        </form>
      )}
      {status === "owner" && <p>ยืนยันบัญชีเจ้าของแล้ว</p>}
      {status === "other" && <p>ยังยืนยันสิทธิ์เจ้าของไม่ได้</p>}
      {(status === "owner" || status === "other") && <button type="button" className="rounded border border-surface px-3 py-2" onClick={() => { if (!busy) void signOut(); }} disabled={busy}>ออกจากบัญชี</button>}
      {notice && <p role="status">{notice}</p>}
    </details>
  );
}
