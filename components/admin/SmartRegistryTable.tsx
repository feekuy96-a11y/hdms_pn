"use client";

import type { ReactNode } from "react";
import workspace from "./AdminWorkspace.module.css";

/** Shared accessible surface for registry rows. The domain owns sorting, filters,
 *  stable identity and actions; this component only handles table presentation. */
export function SmartRegistryTable({ label, children, className = "", tableClassName = "" }: {
  label: string; children: ReactNode; className?: string; tableClassName?: string;
}) {
  return <div className={`${workspace.registryCard} overflow-x-auto rounded-xl border border-surface bg-surface-panel ${className}`}>
    <table role="table" aria-label={label} className={`w-full text-left text-xs text-slate-300 ${tableClassName}`}>
      {children}
    </table>
  </div>;
}
