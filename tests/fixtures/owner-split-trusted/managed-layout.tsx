import type { ReactNode } from "react";
import "leaflet/dist/leaflet.css";
import "@/app/globals.css";
import "@/app/hdms-theme.css";
import "@/app/hdms-popup.css";
import "@/app/detour-map-popup.css";
import "@/app/hdms-map-controls.css";
import "@/app/map-type-markers.css";
import { QueryProvider } from "@/components/providers/QueryProvider";

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="th" className="dark"><body><QueryProvider>{children}</QueryProvider></body></html>;
}
