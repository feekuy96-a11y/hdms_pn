export const LONGDO_VECTOR_BASEMAPS_ENABLED = process.env.NEXT_PUBLIC_HDMS_LONGDO_VECTOR_BASEMAPS_ENABLED === "1";

const longdo = '<a href="https://map.longdo.com/" target="_blank" rel="noopener noreferrer">Longdo Map</a>';
const osm = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>';
const terms = '<a href="https://map.longdo.com/terms/" target="_blank" rel="noopener noreferrer">Terms</a>';
const numap = '<a href="http://www.numap.co.th/" target="_blank" rel="noopener noreferrer">NuMAP</a>';
export const LONGDO_VECTOR_PROFILES = {
  "longdo-osm": { style: "https://msv.longdo.com/vector/longdo_osm.json", source: "osm",
    credits: `${longdo} © ${osm}, ${terms}`, layers: ["road", "road_polygon", "ocean", "area"] },
  "longdo-political": { style: "https://msv.longdo.com/vector/longdo_political.json", source: "longdo",
    credits: `${longdo} © ${numap}, ${osm}, ${terms}`, layers: ["admin", "admin_label", "ocean"] },
} as const;
export type LongdoVectorBase = keyof typeof LONGDO_VECTOR_PROFILES;

export function isLongdoVectorBase(key: string): key is LongdoVectorBase {
  return Object.hasOwn(LONGDO_VECTOR_PROFILES, key);
}
