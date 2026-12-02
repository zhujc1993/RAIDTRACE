// WCL puts one actor's resource snapshot on the event itself.
export function sourceResources(e) {
  return e.sourceResources ?? (e.resourceActor === 1 || e.type === 'position' ? e : undefined);
}

export function targetResources(e) {
  if (e.targetResources) return e.targetResources;
  if (e.resourceActor != null) return e.resourceActor === 2 ? e : undefined;
  return ['damage', 'heal', 'death'].includes(e.type) ? e : undefined;
}
