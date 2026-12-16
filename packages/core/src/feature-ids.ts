/**
 * Ids for GeoJSON features that have none. Feature state — the selection and
 * hover highlight, `api.layers.setFeatureState` — addresses a feature by its id,
 * and most GeoJSON has no id MapLibre can use.
 *
 * Not MapLibre's `generateId`: it numbers every feature and so replaces the ids
 * a file brings along, which a host page may know its features by.
 */

/**
 * The id as MapLibre will see it, or null when it cannot use it. Ids travel as
 * unsigned integers: text that is not a number does not get lost on the way but
 * collides — "layer.12" and "layer.13", as a GeoServer WFS names its features,
 * both arrive as 0.
 */
export function usableId(id: unknown): number | null {
  if (typeof id === "string" && !/^\d+$/.test(id)) return null;
  if (typeof id !== "string" && typeof id !== "number") return null;
  const n = Number(id);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

type GeoJsonObject = { type?: unknown; id?: unknown; features?: unknown };

/**
 * The document with an id on every feature. Usable ids stay, the others are
 * numbered from 1 around them. The input is not touched: inline data is the
 * config object itself.
 */
export function withFeatureIds(doc: unknown): unknown {
  if (typeof doc !== "object" || doc === null) return doc;
  const { type, id, features } = doc as GeoJsonObject;
  if (type === "Feature") return usableId(id) === null ? { ...doc, id: 1 } : doc;
  if (type !== "FeatureCollection" || !Array.isArray(features)) return doc;

  const taken = new Set<number>();
  let missing = false;
  for (const feature of features as GeoJsonObject[]) {
    const used = usableId(feature?.id);
    if (used === null) missing = true;
    else taken.add(used);
  }
  if (!missing) return doc;
  let next = 0;
  const free = (): number => {
    do next++;
    while (taken.has(next));
    return next;
  };
  return {
    ...doc,
    features: (features as GeoJsonObject[]).map((feature) =>
      usableId(feature?.id) === null ? { ...feature, id: free() } : feature,
    ),
  };
}

const PREFIX = "m0geojson://";

let protocol: Promise<void> | undefined;

/**
 * A GeoJSON URL stays MapLibre's to load — when, its errors, `map.loaded()` —
 * so a slow server holds up no other layer. It only goes through a protocol of
 * ours, which numbers the features on the way.
 */
export function ensureGeoJsonProtocol(): Promise<void> {
  protocol ??= import("maplibre-gl").then(
    ({ addProtocol }) => {
      addProtocol(PREFIX.slice(0, -3), async (request, abort) => {
        const url = decodeURIComponent(request.url.slice(PREFIX.length));
        const res = await fetch(url, {
          headers: { Accept: "application/json", ...(request.headers as Record<string, string> | undefined) },
          credentials: request.credentials,
          signal: abort.signal,
        });
        if (!res.ok) throw new Error(`fetching ${url} failed: ${res.status} ${res.statusText}`);
        return { data: withFeatureIds(await res.json()) as object };
      });
    },
    (e: unknown) => {
      protocol = undefined; // a failed chunk load may succeed on the next layer
      throw e;
    },
  );
  return protocol;
}

/** the URL for a source whose features need ids; what fetch() cannot load is left to MapLibre as it is */
export function numberedGeoJsonUrl(url: string): string {
  let absolute: URL;
  try {
    absolute = new URL(url, globalThis.document?.baseURI);
  } catch {
    return url;
  }
  /* encoded, because MapLibre resolves the URL and would take "https:" for a host */
  return /^(https?|blob|data):$/.test(absolute.protocol) ? PREFIX + encodeURIComponent(absolute.href) : url;
}
