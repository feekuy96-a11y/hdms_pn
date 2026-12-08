// Only used by the disposable browser harness, never imported by the browser bundle.
// Separate authorization decision (strict approval) from response construction (allowlist).
export function projectApprovedRegistry(source) {
  return source.flatMap(route => {
    if (route.approved !== true) return [];
    const sections = route.sections.filter(section => section.approved === true).map(section => ({
      sectionCode: section.sectionCode,
      sectionName: section.sectionName,
      kmStartM: section.kmStartM,
      kmEndM: section.kmEndM,
    }));
    if (!sections.length) return [];
    return [{ ownerCode: route.ownerCode, routeCode: route.routeCode, officialName: route.officialName, sections }];
  });
}
