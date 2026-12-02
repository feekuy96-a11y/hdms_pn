import type { ChangeEventHandler } from "react";
import { FileUp } from "lucide-react";

export function RouteImportControl({ onImportFile }: { onImportFile: ChangeEventHandler<HTMLInputElement> }) {
  return (
    <label className="flex min-h-11 w-full cursor-pointer flex-wrap items-center gap-x-2 rounded-xl border border-dashed border-sky-500/50 bg-surface-panel px-3 py-2 text-xs font-semibold text-sky-300 hover:bg-surface-card hover:border-sky-400">
      <FileUp className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>นำเข้าแนวเส้นเพื่อแก้รายละเอียดภายหลัง</span>
      <span className="ml-6 text-[11px] font-normal text-slate-400 sm:ml-auto">KML · SHP · GeoJSON · GPX</span>
      <input
        type="file"
        aria-label="นำเข้าแนวเส้นเพื่อแก้รายละเอียดภายหลัง"
        className="sr-only"
        accept=".kml,.kmz,.zip,.shp,.geojson,.json,.gpx"
        onChange={onImportFile}
      />
    </label>
  );
}
