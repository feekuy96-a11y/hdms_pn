// Optional owner-only bridge. Never mount this handler on a public listener.
export function createLocalSplitDetourProxy({ port, projectUrl, publishableKey, serviceCode, fetcher = fetch }) {
  const project = new URL(projectUrl);
  if (project.protocol !== "https:" || project.username || project.password ||
      !/^[a-z0-9-]+\.supabase\.co$/.test(project.hostname) || project.port ||
      project.pathname !== "/" || project.search || project.hash ||
      !publishableKey || !/^[A-Za-z0-9_-]{43}$/.test(serviceCode)) {
    throw new Error("Invalid owner-only Supabase connection configuration");
  }
  const host = `127.0.0.1:${port}`;
  const origin = `http://${host}`;
  const maxBytes = 6 * 1024 * 1024;
  let running = 0;
  const send = (res, status, data) => {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    res.end(typeof data === "string" ? data : JSON.stringify(data));
  };
  return async (req, res) => {
    if (req.method !== "POST" || req.headers.host !== host || req.headers.origin !== origin ||
        req.headers["sec-fetch-site"] !== "same-origin" || req.headers["x-hdms-local"] !== "1" ||
        req.headers["content-type"] !== "application/json" || req.socket.remoteAddress !== "127.0.0.1") {
      send(res, 403, { error: "Local HDMS access only" });
      return;
    }
    if (running >= 2) {
      send(res, 429, { error: "Previous local operations still in progress" });
      return;
    }
    const declared = Number(req.headers["content-length"] ?? 0);
    if (declared > maxBytes) {
      send(res, 413, { error: "Request too large" });
      return;
    }
    running++;
    const chunks = [];
    let count = 0;
    try {
      for await (const chunk of req) {
        count += chunk.length;
        if (count > maxBytes) {
          send(res, 413, { error: "Request too large" });
          return;
        }
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks, count).toString("utf8");
      let json;
      try { json = JSON.parse(body); } catch { send(res, 400, { error: "Invalid request" }); return; }
      if (!json || (json.action !== "read" && json.action !== "save")) {
        send(res, 400, { error: "Invalid action" });
        return;
      }
      const reply = await fetcher(new URL("/functions/v1/hdms-split-detour", project), {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: publishableKey, "x-hdms-staff-code": serviceCode },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(55_000),
      });
      // Do not expose upstream debug messages (or credentials from a bad response).
      if (!reply.ok) {
        send(res, reply.status, { error: "Supabase did not accept the operation" });
        return;
      }
      const result = await reply.json();
      if (!Number.isSafeInteger(result?.revision) || result.revision < 0 || !result.details) {
        send(res, 502, { error: "Invalid Supabase result" });
        return;
      }
      send(res, 200, { revision: result.revision, details: result.details });
    } catch {
      if (!res.headersSent && !res.destroyed) send(res, 502, { error: "Could not confirm Supabase result" });
    } finally { running--; }
  };
}
