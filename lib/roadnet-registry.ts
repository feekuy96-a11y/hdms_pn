export type RegistrySection = Readonly<{
  sectionCode: string;
  sectionName: string;
  kmStartM: number;
  kmEndM: number;
}>;

export type RegistryRoute = Readonly<{
  ownerCode: string;
  routeCode: string;
  officialName: string;
  sections: readonly RegistrySection[];
}>;

export type HighwayKmRange = Readonly<{ kmStartM: number; kmEndM: number }>;

function validMeters(value: number) {
  return Number.isSafeInteger(value) && value >= 0;
}

export function parseRegistryKmPost(value: string): number | null {
  const post = value.trim().match(/^(\d+)\s*\+\s*(\d{3})$/);
  if (!post) return null;
  const meters = Number(post[1]) * 1000 + Number(post[2]);
  return validMeters(meters) ? meters : null;
}

export function formatRegistryKmPost(meters: number): string | null {
  if (!validMeters(meters)) return null;
  return `${Math.floor(meters / 1000)}+${String(meters % 1000).padStart(3, "0")}`;
}

function searchableRouteCode(value: string) {
  return /^\d+$/.test(value) ? value.replace(/^0+(?=\d)/, "") : value;
}

export function searchRegistryRoutes(routes: readonly RegistryRoute[], ownerCode: string, query: string) {
  const term = query.trim().toLocaleLowerCase("th");
  const code = searchableRouteCode(term);
  return routes.filter(route => route.ownerCode === ownerCode && (!term
    || searchableRouteCode(route.routeCode.toLocaleLowerCase("th")) === code
    || route.officialName.toLocaleLowerCase("th").includes(term)));
}

export function selectRegistrySection(routes: readonly RegistryRoute[], ownerCode: string, routeCode: string, sectionCode: string) {
  const scoped = routes.filter(route => route.ownerCode === ownerCode && route.routeCode === routeCode);
  if (scoped.length !== 1) return null;
  const sections = scoped[0].sections.filter(section => section.sectionCode === sectionCode);
  return sections.length === 1 ? sections[0] : null;
}

function validRange(range: HighwayKmRange) {
  return validMeters(range.kmStartM) && validMeters(range.kmEndM) && range.kmStartM < range.kmEndM;
}

export function registryRangesOverlap(a: HighwayKmRange, b: HighwayKmRange) {
  return validRange(a) && validRange(b) && a.kmStartM < b.kmEndM && b.kmStartM < a.kmEndM;
}

export function registryRangeWithinSection(range: HighwayKmRange, section: HighwayKmRange) {
  return validRange(range) && validRange(section)
    && section.kmStartM <= range.kmStartM && range.kmEndM <= section.kmEndM;
}
