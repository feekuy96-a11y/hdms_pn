import postgres from "npm:postgres@3.4.7";
import { buildOperatorInviteEdge } from "../../../tools/focus-commissioning/operator-invite-edge.candidate.ts";
Deno.serve(buildOperatorInviteEdge(Deno.env, postgres));
