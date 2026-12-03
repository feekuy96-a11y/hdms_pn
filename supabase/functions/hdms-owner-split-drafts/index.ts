import {configureProtectedSplit} from "./runtime.ts";
Deno.serve(await configureProtectedSplit("drafts"));
