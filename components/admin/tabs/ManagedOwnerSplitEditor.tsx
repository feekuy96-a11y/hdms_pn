"use client";

import type { ComponentProps } from "react";
import { AggregateDividedDetourDraft } from "./AggregateDividedDetourDraft";
import type { SplitRouteServices } from "./DividedDetourLocalEditor";
import { OwnerSplitBrokerGate } from "./OwnerSplitBrokerGate";

type Props = Omit<ComponentProps<typeof AggregateDividedDetourDraft>, "requestDraft" | "routeServices" | "metadataFields" | "sideRevisions"> & {
  platformSignOutPath?: string;
  // An explicitly supplied and authorized private route adapter only. The
  // absent capability disables routing rather than invoking legacy endpoints.
  privateRouteServices?: SplitRouteServices;
};

/** Dedicated top-level owner host only. Not mounted by the static /admin. */
export function ManagedOwnerSplitEditor({ platformSignOutPath, privateRouteServices, ...editor }: Props) {
  return <OwnerSplitBrokerGate platformSignOutPath={platformSignOutPath}
    renderVerifiedEditor={request => <AggregateDividedDetourDraft {...editor}
      requestDraft={request} routeServices={privateRouteServices ?? null} metadataFields sideRevisions />} />;
}
