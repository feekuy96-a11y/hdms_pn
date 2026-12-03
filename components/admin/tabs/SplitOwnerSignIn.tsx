"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { createOwnerDraftRequester, createSplitOwnerClient, forgetSplitOwnerBrowserSession } from "@/lib/split-owner-auth";
import { SplitDetourApiError } from "@/lib/split-detour-api";

type Status = "idle" | "checking" | "signIn" | "ready" | "denied" | "unavailable";

export function useSplitOwnerSignIn(active: boolean) {
  const clientRef = useRef<SupabaseClient | null>(null);
  const acceptedToken = useRef<string | null>(null);
  const acceptedExpiry = useRef(0);
  const acceptedUser = useRef<string | null>(null);
  const checking = useRef<string | null>(null);
  const generation = useRef(0);
  const loggingOut = useRef(false);
  const [status, setStatus] = useState<Status>("idle");
  const [challengeEmail, setChallengeEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const deny = useCallback(() => {
    generation.current++;
    checking.current = null;
    acceptedToken.current = null;
    acceptedExpiry.current = 0;
    acceptedUser.current = null;
    setStatus("denied");
  }, []);

  const readAccepted = useCallback(async () =>
    Date.now() < acceptedExpiry.current ? acceptedToken.current : null, []);
  const requester = useMemo(() => createOwnerDraftRequester(readAccepted, deny), [readAccepted, deny]);

  const validate = useCallback(async (session: Session | null) => {
    if (loggingOut.current) return;
    const token = session?.access_token;
    const expiry = (session?.expires_at || 0) * 1000;
    if (!session || !token || expiry <= Date.now()) {
      generation.current++;
      checking.current = null;
      acceptedToken.current = null;
      acceptedExpiry.current = 0;
      acceptedUser.current = null;
      setStatus("signIn");
      return;
    }
    if (checking.current === token || (acceptedToken.current === token && Date.now() < acceptedExpiry.current)) return;
    const version = ++generation.current;
    checking.current = token;
    const userId = session.user.id;
    // Renew the same already-authorized session without discarding an open
    // draft. Until the new token is verified, use only the still-valid old one.
    const currentStillValid = acceptedUser.current === userId &&
      acceptedToken.current && Date.now() < acceptedExpiry.current;
    if (!currentStillValid) {
      acceptedToken.current = null;
      acceptedExpiry.current = 0;
      acceptedUser.current = null;
      setStatus("checking");
    }
    try {
      // The project Edge verifies the token + immutable owner UID. Browser auth
      // alone is never sufficient to show private drafts, even after refresh.
      const probe = createOwnerDraftRequester(async () => token, () => {});
      await probe({ action: "listDrafts", limit: 1 });
      if (generation.current !== version) return;
      acceptedToken.current = token;
      acceptedExpiry.current = expiry;
      acceptedUser.current = userId;
      setChallengeEmail("");
      setNotice("");
      setStatus("ready");
    } catch (error) {
      if (generation.current !== version) return;
      if (error instanceof SplitDetourApiError && (error.status === 401 || error.status === 403)) deny();
      else setStatus("unavailable");
    } finally {
      if (generation.current === version) checking.current = null;
    }
  }, [deny]);

  const recheck = useCallback(async () => {
    try {
      const client = clientRef.current;
      if (!client) return;
      const result = await client.auth.getSession();
      await validate(result.error ? null : result.data.session);
    } catch { setStatus("unavailable"); }
  }, [validate]);

  useEffect(() => {
    if (!active) { setStatus("idle"); setChallengeEmail(""); setNotice(""); return; }
    let mounted = true;
    setStatus("checking");
    loggingOut.current = false;
    let client: SupabaseClient;
    try { client = createSplitOwnerClient(); }
    catch { setStatus("unavailable"); return; }
    clientRef.current = client;
    const listener = client.auth.onAuthStateChange((_event, session) => {
      // Do not call auth methods or await remote work in the Auth callback.
      queueMicrotask(() => { if (mounted) void validate(session); });
    });
    const expiry = window.setInterval(() => {
      if (acceptedToken.current && Date.now() >= acceptedExpiry.current) deny();
    }, 1_000);
    return () => {
      mounted = false;
      generation.current++;
      acceptedToken.current = null;
      acceptedExpiry.current = 0;
      acceptedUser.current = null;
      checking.current = null;
      clientRef.current = null;
      listener.data.subscription.unsubscribe();
      void client.auth.stopAutoRefresh();
      window.clearInterval(expiry);
    };
  }, [active, deny, validate]);

  async function sendCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = new FormData(event.currentTarget).get("email")?.toString().trim() ?? "";
    if (busy || !clientRef.current || !email || email.length > 254) return;
    setBusy(true);
    setNotice("");
    try {
      await clientRef.current.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
      // Same UI for eligible and ineligible addresses; don't expose account existence.
      setChallengeEmail(email);
      setNotice("หากบัญชีนี้รับรหัสได้ ให้ตรวจอีเมลแล้วกรอกรหัส");
    } catch { setNotice("ยังส่งคำขอไม่ได้ กรุณาลองใหม่ภายหลัง"); }
    finally { setBusy(false); }
  }

  async function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = new FormData(event.currentTarget).get("token")?.toString().trim() ?? "";
    if (busy || !clientRef.current || !challengeEmail || !/^\d{6,10}$/.test(token)) return;
    setBusy(true);
    setNotice("");
    try {
      const result = await clientRef.current.auth.verifyOtp({ email: challengeEmail, token, type: "email" });
      if (result.error || !result.data.session) setNotice("ยืนยันรหัสไม่ได้ กรุณาตรวจรหัสหรือลองขอใหม่");
      else await validate(result.data.session);
    } catch { setNotice("ยังยืนยันรหัสไม่ได้ กรุณาลองใหม่ภายหลัง"); }
    finally { setBusy(false); }
  }

  async function signOut() {
    if (busy || !clientRef.current) return;
    const client = clientRef.current;
    loggingOut.current = true;
    deny(); setBusy(true); setChallengeEmail(""); setNotice("");
    try {
      const result = await client.auth.signOut({ scope: "local" });
      if (result.error) setNotice("ออกจากแบบฟอร์มแล้ว แต่ยังยืนยันการออกจากบัญชีไม่ได้ กรุณาลองใหม่");
      else setStatus("signIn");
    } catch { setNotice("ออกจากแบบฟอร์มแล้ว แต่ยังยืนยันการออกจากบัญชีไม่ได้ กรุณาลองใหม่"); }
    finally {
      forgetSplitOwnerBrowserSession();
      loggingOut.current = false;
      setBusy(false);
    }
  }

  return { status, busy, notice, challengeEmail, requester, sendCode, verifyCode, signOut, recheck,
    clearChallenge: () => { setChallengeEmail(""); setNotice(""); },
    chooseAccount: () => { setChallengeEmail(""); setNotice(""); setStatus("signIn"); } };
}

type OwnerSignIn = ReturnType<typeof useSplitOwnerSignIn>;
const button = "min-h-11 rounded-md border border-surface px-3 text-sm font-semibold";
const field = "min-h-11 w-full rounded-md border border-surface bg-surface-card px-3 text-sm";

export function SplitOwnerSignIn({ owner, signOutDisabled }: { owner: OwnerSignIn; signOutDisabled: boolean }) {
  return (
    <section aria-label="ยืนยันบัญชีสำหรับทางเลี่ยงแยกฝั่ง" className="space-y-2 rounded-xl border border-surface bg-surface-panel p-3">
      {owner.status === "ready" ? <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">ยืนยันบัญชีเจ้าของแล้ว</p>
        <button type="button" className={button} onClick={() => void owner.signOut()} disabled={owner.busy || signOutDisabled}>ออกจากบัญชีทางเลี่ยง</button>
      </div> : <>
        <h3 className="text-sm font-bold">ยืนยันบัญชีเจ้าของ</h3>
        {owner.status === "checking" || owner.status === "idle" ? <p role="status" className="text-sm">กำลังตรวจสิทธิ์บัญชี</p>
          : owner.status === "unavailable" ? <>
            <p role="status" className="text-sm">ยังตรวจสิทธิ์ไม่ได้ ข้อมูลร่างยังไม่เปิด</p>
            <button type="button" className={button} onClick={() => void owner.recheck()}>ตรวจสิทธิ์อีกครั้ง</button>
          </> : owner.status === "denied" ? <>
            <p role="alert" className="text-sm">บัญชีนี้ไม่พร้อมใช้งานแบบฟอร์มส่วนตัว หรือสิทธิ์หมดอายุ</p>
            <button type="button" className={button} onClick={owner.chooseAccount} disabled={owner.busy}>ยืนยันบัญชีอีกครั้ง</button>
            <button type="button" className={button} onClick={() => void owner.signOut()} disabled={owner.busy}>ออกจากบัญชีทางเลี่ยง</button>
          </> : owner.challengeEmail ? <form key="verify-code" className="space-y-2" onSubmit={owner.verifyCode}>
            <label className="block text-sm">รหัสจากอีเมล<input className={field} name="token" type="text" inputMode="numeric"
              autoComplete="one-time-code" pattern="[0-9]{6,10}" minLength={6} maxLength={10} required /></label>
            <button type="submit" className={button} disabled={owner.busy}>ยืนยันรหัส</button>
            <button type="button" className={button} onClick={owner.clearChallenge} disabled={owner.busy}>เปลี่ยนอีเมลหรือขอรหัสใหม่</button>
          </form> : <form key="request-code" className="space-y-2" onSubmit={owner.sendCode}>
            <label className="block text-sm">อีเมลบัญชีเจ้าของ<input className={field} type="email" name="email" autoComplete="email" maxLength={254} required /></label>
            <button type="submit" className={button} disabled={owner.busy}>ขอรหัสยืนยัน</button>
          </form>}
      </>}
      {owner.notice && <p role="status" className="text-sm">{owner.notice}</p>}
    </section>
  );
}
