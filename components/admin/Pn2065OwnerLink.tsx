"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { pn2065OwnerPending, pn2065OwnerRedirect, requestPn2065OwnerLink, resolvePn2065OwnerLink } from "@/lib/pn2065-owner-link.mjs";

const enabled = process.env.NEXT_PUBLIC_HDMS_PN2065_OWNER_LINK_START === "1";
const attempt = () => window.localStorage.getItem(pn2065OwnerPending);

export function Pn2065OwnerLink() {
  const [stage,setStage]=useState<"off"|"start"|"waiting"|"returned"|"failed">("off");
  const [email,setEmail]=useState("");
  const busy=useRef(false);
  const exchange=useRef<Promise<void> | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let mounted=true;
    void (async () => {
      try {
        const target=resolvePn2065OwnerLink({enabled,href:location.href,pendingAt:attempt()});
        if (target==="start") {
          if (mounted) setStage("start");
        } else if (target==="finish") {
          // The same-browser Supabase client owns the PKCE verifier and clears the Auth code.
          // Do not manually exchange twice or copy this code/session outside the browser.
          if (!exchange.current) exchange.current=(async()=>{
            try { await createClient().auth.getSession(); }
            finally {
              localStorage.removeItem(pn2065OwnerPending);
              const clean=new URL(location.href);
              clean.searchParams.delete("code");
              history.replaceState(history.state,"",clean);
            }
          })();
          await exchange.current;
          const result=await createClient().auth.getUser();
          if (mounted) setStage(result.data.user?.is_anonymous===false && !result.error ? "returned" : "failed");
        }
      } catch { if (mounted) setStage("failed"); }
    })();
    return () => { mounted=false; };
  }, []);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (stage!=="start" || busy.current || location.href!==pn2065OwnerRedirect+"#pn2065-owner-link") return;
    busy.current=true;
    setStage("waiting");
    try {
      localStorage.setItem(pn2065OwnerPending,String(Date.now()));
      const client=createClient();
      const ok=await requestPn2065OwnerLink({email, signInWithOtp:input=>client.auth.signInWithOtp(input)});
      if (!ok) { localStorage.removeItem(pn2065OwnerPending); setStage("failed"); }
    } catch {
      localStorage.removeItem(pn2065OwnerPending);
      setStage("failed");
    } finally { setEmail(""); }
  }

  if (stage==="off") return null;
  return <section className="mx-auto my-2 max-w-lg rounded border border-slate-700 bg-slate-950 p-3 text-slate-100" aria-label="ยืนยันบัญชีสำหรับทดสอบ Longdo">
    {stage==="start" && <form onSubmit={send} className="flex flex-wrap items-end gap-2">
      <label className="grow">อีเมลบัญชีเดิม
        <input type="email" required autoComplete="email" value={email} maxLength={254} onChange={event=>setEmail(event.target.value)} className="block w-full rounded bg-slate-800 p-2" />
      </label>
      <button className="rounded border border-sky-400 p-2" type="submit">ส่งลิงก์ยืนยัน</button>
    </form>}
    <div role="status">
      {stage==="waiting" && "ถ้าบัญชีนี้เปิดใช้งานอยู่ ให้เปิดลิงก์จากอีเมลในเบราว์เซอร์เดิม ไม่ต้องกดซ้ำ"}
      {stage==="returned" && "ยืนยันบัญชีแล้ว ยังไม่ได้เรียก Longdo"}
      {stage==="failed" && "ยืนยันบัญชีไม่สำเร็จ ยังไม่ได้เรียก Longdo"}
    </div>
  </section>;
}
