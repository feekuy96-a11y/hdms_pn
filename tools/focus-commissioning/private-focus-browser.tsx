// Bundled only inside the disposable Playwright fixture.
import { createRoot } from "react-dom/client";
import { PrivateFocusCheckpointForm } from "../../components/admin/tabs/PrivateFocusCheckpoint";

const query = new URLSearchParams(location.search);
const direction = query.get("direction") === "REVERSE" ? "REVERSE" : "FORWARD";
const token = query.get("unauthorized") === "1" ? "unscoped-fixture" : "scoped-fixture";
const send = async (body:unknown, signal?:AbortSignal) => (await fetch("/functions/v1/hdms-owner-private-focus", {
  method:"POST",signal,headers:{"Content-Type":"application/json",Authorization:`Bearer ${token}`},
  body:JSON.stringify(body)
})).json();
createRoot(document.querySelector("#focus-fixture")!).render(
  <PrivateFocusCheckpointForm routeId="fixture-browser" direction={direction} send={send}/>
);
