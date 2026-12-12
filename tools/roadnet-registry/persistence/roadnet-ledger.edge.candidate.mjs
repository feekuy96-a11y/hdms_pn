import postgres from "npm:postgres@3.4.7";
import { createRoadnetEdgeCandidate } from "./roadnet-edge.candidate.mjs";

Deno.serve(createRoadnetEdgeCandidate({
  enabled: Deno.env.get("HDMS_ROADNET_LEDGER_ENABLED"),
  origin: Deno.env.get("HDMS_ROADNET_LEDGER_ORIGIN"),
  projectRef: Deno.env.get("HDMS_ROADNET_LEDGER_PROJECT_REF"),
  dsn: Deno.env.get("HDMS_ROADNET_LEDGER_DATABASE_URL"),
  postgres,
}));
