import { appendFileSync } from "node:fs";

const { GITHUB_EVENT_NAME, GITHUB_REF, HDMS_WORKFLOW_RUN_BRANCH, HDMS_BASEMAP_NORMAL_SETTING, GITHUB_ENV } = process.env;

const main = GITHUB_EVENT_NAME === "workflow_run"
  ? HDMS_WORKFLOW_RUN_BRANCH === "main"
  : GITHUB_EVENT_NAME === "workflow_dispatch" && GITHUB_REF === "refs/heads/main";
const state = HDMS_BASEMAP_NORMAL_SETTING == null || HDMS_BASEMAP_NORMAL_SETTING === "" ? "unset"
  : HDMS_BASEMAP_NORMAL_SETTING === "0" ? "rollback"
  : HDMS_BASEMAP_NORMAL_SETTING === "1" ? "enabled"
  : "invalid";
const enabled = main && (state === "unset" || state === "enabled") ? "1" : "0";
if (!GITHUB_ENV) throw Error("missing GitHub environment file");
appendFileSync(GITHUB_ENV, `NEXT_PUBLIC_HDMS_COMBINED_BASEMAP_NORMAL=${enabled}\n`);
console.log(`Normal basemap rollout: branch=${main ? "main" : "other"} setting=${state} enabled=${enabled}`);
