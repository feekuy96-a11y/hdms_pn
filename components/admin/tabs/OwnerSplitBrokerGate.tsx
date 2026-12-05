"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createOwnerBrokerRequest, readOwnerBrokerSession, safeOwnerPlatformSignOut, type BrokerSession } from "@/lib/split-owner-broker";
import type { DraftRequester } from "@/lib/aggregate-detour-draft-api";
import { SplitDetourApiError } from "@/lib/split-detour-api";

type State = { phase: "checking" | "denied" | "offline" } | { phase: "ready"; session: BrokerSession };

/**
 * Mount only in the separately trusted top-level private app, never the
 * original shared Admin or an iframe. No direct Auth/Storage session fallback.
 * The editor factory is deliberately absent in the dormant prototype.
 */
export function OwnerSplitBrokerGate({ renderVerifiedEditor, platformSignOutPath }: {
  platformSignOutPath?: string;
  renderVerifiedEditor?: (request: DraftRequester) => ReactNode;
}) {
  const grant = useRef(false);
  const activeCheck = useRef<AbortController | undefined>(undefined);
  const [state, setState] = useState<State>({ phase: "checking" });
  const invalidate = useCallback(() => {
    activeCheck.current?.abort();
    grant.current = false;
    setState({ phase: "denied" });
  }, []);
  const allowed = useCallback(() => grant.current, []);
  const platformExit = typeof window === "undefined" ? undefined : safeOwnerPlatformSignOut(platformSignOutPath, window.location.origin);
  const request = useMemo(() => createOwnerBrokerRequest(allowed, invalidate), [allowed, invalidate]);

  const check = useCallback(async () => {
    activeCheck.current?.abort();
    grant.current = false;
    setState({ phase: "checking" });
    const control = new AbortController();
    activeCheck.current = control;
    try {
      if (window.top !== window.self) {
        invalidate();
        return;
      }
      const session = await readOwnerBrokerSession(fetch, control.signal);
      if (control.signal.aborted) return;
      grant.current = session.canWrite;
      setState({ phase: "ready", session });
    } catch (error) {
      if (control.signal.aborted) return;
      setState({ phase: error instanceof SplitDetourApiError && [401, 403].includes(error.status) ? "denied" : "offline" });
    }
  }, [invalidate]);
  useEffect(() => {
    void check();
    return () => {
      grant.current = false;
      activeCheck.current?.abort();
    };
  }, [check]);

  return <section aria-label="สิทธิ์แบบฟอร์มทางเลี่ยงแยกฝั่ง" className="space-y-3 rounded-xl border border-surface bg-surface-panel p-4">
    <h2 className="font-heading font-bold">ทางเลี่ยงแยกฝั่ง</h2>
    {state.phase === "checking" && <p role="status">กำลังตรวจเซสชันเจ้าของ</p>}
    {state.phase === "denied" && <p role="alert">ยังไม่พบสิทธิ์เจ้าของสำหรับเปิดข้อมูลส่วนตัว</p>}
    {state.phase === "offline" && <p role="status">ยังติดต่อระบบยืนยันสิทธิ์ไม่ได้ ไม่มีการส่งข้อมูล</p>}
    {(state.phase === "denied" || state.phase === "offline") && <button type="button" className="min-h-11 px-3 underline" onClick={() => void check()}>ตรวจสิทธิ์อีกครั้ง</button>}
    {state.phase === "ready" && <>
      <p role="status">{state.session.canWrite && renderVerifiedEditor ?
        "ยืนยันเซสชันเจ้าของแล้ว" : "ยืนยันเซสชันเจ้าของแล้ว แต่ยังไม่เปิดแก้ไขหรือบันทึกข้อมูล"}</p>
      {platformExit && <a className="inline-flex min-h-11 items-center px-3 underline" href={platformExit}>ออกจากเซสชันเจ้าของ</a>}
      {state.session.canWrite && renderVerifiedEditor ? renderVerifiedEditor(request) : null}
    </>}
  </section>;
}
