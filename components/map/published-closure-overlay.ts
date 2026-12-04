import type * as Leaflet from "leaflet";
import { publicClosurePhotoSource } from "../../lib/public-closure-notices";
import { safeLocalPhoto } from "../../lib/closure-local-record";

export interface PublishedClosureOverlay {
  line: [number, number][];
  startLabel: string;
  endLabel: string;
  startPhoto?: string;
  endPhoto?: string;
}

type ClosurePoint = [number,number];
export interface LocalClosureOverlay extends PublishedClosureOverlay {
  startPosition:ClosurePoint|null;
  endPosition:ClosurePoint|null;
  isPicking:boolean;
}

export const PUBLISHED_CLOSURE_ORANGE = "#c2410c";
const iconHtml = '<button type="button" style="position:absolute;inset:0;width:100%;height:100%;padding:0;border:0;background:transparent;pointer-events:auto;touch-action:manipulation;cursor:pointer"><span aria-hidden="true" style="position:absolute;inset:6px;display:grid;place-items:center;border:2px solid white;border-radius:9999px;background:#c2410c;color:white;box-shadow:0 1px 5px #0008"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h18v8H3zM6 15v5m12-5v5M5 14l6-6m3 6 6-6"/></svg></span></button>';

function validPoint(point: unknown): point is [number, number] {
  if (!Array.isArray(point) || point.length !== 2) return false;
  const [lon, lat] = point;
  return Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 && Math.abs(lat) <= 90 &&
    !(lon === 0 && lat === 0);
}

export function mountPublishedClosureOverlay(L:typeof Leaflet,map:Leaflet.Map,closure:PublishedClosureOverlay) {
  return mountClosureOverlay(L,map,closure);
}
export function mountLocalClosureOverlay(L:typeof Leaflet,map:Leaflet.Map,closure:LocalClosureOverlay) {
  return mountClosureOverlay(L,map,closure,closure);
}

function mountClosureOverlay(
  L: typeof Leaflet, map: Leaflet.Map, closure: PublishedClosureOverlay, local?:LocalClosureOverlay,
): (() => void) | undefined {
  const { line, startLabel, endLabel, startPhoto, endPhoto } = closure;
  if (!startLabel.trim() || !endLabel.trim()) return;
  const validLine=Array.isArray(line)&&line.length>=2&&line.every(validPoint);
  if(!validLine&&!local)return;
  const group = L.layerGroup().addTo(map);
  const renderer = L.svg();
  const toLatLng=([lon,lat]:ClosurePoint):Leaflet.LatLngTuple=>[lat,lon];
  const coordinates=validLine?line.map(toLatLng):[];
  if(validLine){
    L.polyline(coordinates, {
      renderer, className: "hdms-published-closure-outline", color: "#fff", weight: 8, opacity: 0.9, interactive: false,
    }).addTo(group);
    L.polyline(coordinates, {
      renderer, className: "hdms-published-closure-line", color: PUBLISHED_CLOSURE_ORANGE, weight: 5, opacity: 1, interactive: false,
    }).addTo(group);
  
  }
  function addEndpoint(coordinate: Leaflet.LatLngTuple, letter:string, label: string, photos: Array<[string | undefined,string]>) {
    const popup = document.createElement("div");
    const title = document.createElement("p");
    title.textContent = label;
    popup.append(title);
    const deferredImages: Array<[HTMLImageElement,string]> = [];
    for (const [source,alt] of photos) {
      const url = local ? (source && safeLocalPhoto(source) ? source : "") : publicClosurePhotoSource(source);
      if (!url) continue;
      const image = document.createElement("img");
      image.alt=alt;image.loading="lazy";image.decoding="async";image.referrerPolicy="no-referrer";
      image.style.cssText="display:block;max-width:100%;max-height:11rem;object-fit:contain;margin-top:.5rem";
      image.addEventListener("error",()=>{
        const unavailable=document.createElement("span");
        unavailable.textContent="ยังโหลดรูปนี้ไม่ได้";
        image.replaceWith(unavailable);
      },{once:true});
      deferredImages.push([image,url]);
      popup.append(image);
    }
    const icon = L.divIcon({ className: "hdms-published-closure-endpoint"+(local?" doh-draft-endpoint":""), html: local?.isPicking?iconHtml.replace(/pointer-events:auto/g,"pointer-events:none"):iconHtml, iconSize: [44, 44], iconAnchor: [22, 22] });
    const marker = L.marker(coordinate, { icon, interactive: false, keyboard: false, draggable: false, zIndexOffset: 900 })
      .bindPopup(popup).addTo(group);
    marker.once("popupopen",()=>{for(const [image,url] of deferredImages)image.src=url;});
    const button = marker.getElement()?.querySelector("button");
    if (!button) return;
    button.setAttribute("aria-label", label);
    button.title = label;
    const badge=document.createElement("small");
    badge.textContent=letter;badge.setAttribute("aria-hidden","true");
    badge.style.cssText="position:absolute;right:0;bottom:0;background:#fff;color:#7c2d12;border:1px solid #c2410c;border-radius:999px;padding:0 3px;font-size:9px;font-weight:700";
    button.append(badge);
    if(local?.isPicking){button.tabIndex=-1;button.setAttribute("aria-disabled","true");return;}
    // A native hit target receives enter/space and touch-generated clicks without
    // relying on the nested map's delegated Leaflet marker click.
    L.DomEvent.disableClickPropagation(button);
    button.addEventListener("click", () => marker.openPopup());
  }
  const a=local?(validPoint(local.startPosition)?toLatLng(local.startPosition):undefined):coordinates[0];
  const b=local?(validPoint(local.endPosition)?toLatLng(local.endPosition):undefined):coordinates[coordinates.length-1];
  // Coincident confirmed endpoints share one marker; never nudge operational geometry.
  if (a&&b&&a[0] === b[0] && a[1] === b[1]) {
    addEndpoint(a, "A/B", `ต้นทาง ${startLabel} · ปลายทาง ${endLabel}`, [[startPhoto,"รูปจุดเริ่มปิดทาง A"],[endPhoto,"รูปจุดสิ้นสุดปิดทาง B"]]);
  } else {
    if(a)addEndpoint(a, "A", `ต้นทาง ${startLabel}`, [[startPhoto,"รูปจุดเริ่มปิดทาง A"]]);
    if(b)addEndpoint(b, "B", `ปลายทาง ${endLabel}`, [[endPhoto,"รูปจุดสิ้นสุดปิดทาง B"]]);
  }
  return () => { group.remove(); renderer.remove(); };
}
