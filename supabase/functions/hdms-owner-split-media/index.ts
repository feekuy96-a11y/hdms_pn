import {configureProtectedSplit} from "../hdms-owner-split-drafts/runtime.ts";
Deno.serve(await configureProtectedSplit("media"));
