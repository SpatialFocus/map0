import type { Map as MapLibreMap, MapGeoJSONFeature, MapMouseEvent } from "maplibre-gl";
import type { HoverConfig } from "@map0/schema";
import type { LayerManager } from "./layers.js";
import type { Emitter } from "./signals.js";
import type { FeatureInfoResult, SourceAdapter } from "./adapters/types.js";
import type { CoreEvents } from "./events.js";
import type { HighlightManager, HighlightTarget } from "./highlight.js";
import type { Translate } from "./i18n.js";
import { escapeHtml, renderTemplate } from "./template.js";

/** what tells the feature under the pointer from the one before, without its whole geometry */
function hoverKey(layer: SourceAdapter, hit: MapGeoJSONFeature): string {
  let start: unknown = hit.id === undefined && "coordinates" in hit.geometry ? hit.geometry.coordinates : null;
  while (Array.isArray(start) && Array.isArray(start[0])) start = start[0];
  return JSON.stringify([layer.def.id, hit.sourceLayer, hit.id, hit.properties, start]);
}

/**
 * Wire click → feature info (+ selection highlight) and hover → tooltip + mark.
 * `isLocked` lets a modal map interaction (measuring) take over the pointer:
 * clicking to set a vertex must not also open a popup underneath it.
 */
export function wireFeatureInfo(
  map: MapLibreMap,
  layers: LayerManager,
  emitter: Emitter<CoreEvents>,
  highlight: HighlightManager,
  t: Translate,
  isLocked: () => boolean = () => false,
): () => void {
  let requestSeq = 0;

  /** MapLibre layer ids of every visible, queryable adapter — the hit-test set */
  const interactiveIds = (): string[] => {
    const ids: string[] = [];
    for (const a of layers.queryable) {
      for (const id of a.interactiveLayerIds) if (map.getLayer(id)) ids.push(id);
    }
    return ids;
  };

  const onClick = async (e: MapMouseEvent) => {
    if (isLocked()) return;
    const adapters = layers.queryable;
    if (adapters.length === 0) return;
    const seq = ++requestSeq;

    /* a cluster bubble on top has no popup to offer — it zooms in until it breaks
       apart. To the UI it is still a click that hit nothing: whatever the previous
       click opened goes away */
    const ids = interactiveIds();
    const top = ids.length > 0 ? map.queryRenderedFeatures(e.point, { layers: ids })[0] : undefined;
    const clusterOwner = top ? layers.adapterForMapLayer(top.layer.id) : undefined;
    if (top && clusterOwner?.isCluster(top) && clusterOwner.expandCluster) {
      highlight.select([]);
      emitter.emit("featureclick", { lngLat: [e.lngLat.lng, e.lngLat.lat], results: [] });
      await clusterOwner.expandCluster(top);
      return;
    }

    const settled = await Promise.allSettled(
      adapters.map((a) => a.featureInfo!({ lngLat: e.lngLat, point: e.point })),
    );
    if (seq !== requestSeq || isLocked()) return;
    const results: FeatureInfoResult[] = [];
    const targets: HighlightTarget[] = [];
    settled.forEach((s, i) => {
      if (s.status === "rejected") console.warn("[map0] feature info failed", s.reason);
      if (s.status === "rejected" || !s.value) return;
      const { marks, ...result } = s.value; // the marks are ours, the rest goes to the host page
      results.push(result);
      result.highlightFeatures?.forEach((feature, j) =>
        targets.push({ layer: adapters[i]!, feature, mark: marks?.[j] }),
      );
    });
    highlight.select(targets);
    /* emitted on a miss as well (empty `results`): the UI has to know that a
       tap landed on nothing so it can put away what the previous tap opened —
       an anchored popup closes itself on any map click, a bottom sheet cannot */
    emitter.emit("featureclick", { lngLat: [e.lngLat.lng, e.lngLat.lat], results });
  };

  let hoverActive = false;
  const onMove = (e: MapMouseEvent) => {
    if (isLocked()) return onLeave();
    const ids = interactiveIds();
    if (ids.length === 0) return onLeave();
    const hits = map.queryRenderedFeatures(e.point, { layers: ids });
    map.getCanvas().style.cursor = hits.length > 0 ? "pointer" : "";

    /* tooltip (F5.4) and mark belong to one feature: the first hit whose layer has either */
    let payload: { point: [number, number]; html: string } | null = null;
    let marked: string | null = null;
    let target: (() => HighlightTarget) | undefined;
    for (const hit of hits) {
      const adapter = layers.adapterForMapLayer(hit.layer.id);
      const hover = (adapter?.def as { hover?: HoverConfig | false } | undefined)?.hover;
      if (!adapter || !hover || !(hover.content || hover.highlight)) continue;
      if (hover.highlight && !adapter.isCluster(hit)) {
        marked = hoverKey(adapter, hit);
        target = () => ({ layer: adapter, feature: hit, mark: adapter.markFor(hit) });
      }
      if (!hover.content) break;
      const props = (hit.properties ?? {}) as Record<string, unknown>;
      /* a cluster bubble carries MapLibre's aggregate properties, not the author's —
         their template would render blank, so say how many features it stands for */
      const html =
        adapter.isCluster(hit)
          ? `${escapeHtml(props.point_count)} ${escapeHtml(t("popup.cluster"))}`
          : renderTemplate(hover.content, props);
      payload = { point: [e.point.x, e.point.y], html };
      break;
    }
    highlight.hover(marked, target);
    if (payload || hoverActive) {
      emitter.emit("featurehover", payload);
      hoverActive = payload !== null;
    }
  };

  const onLeave = () => {
    highlight.hover(null);
    if (hoverActive) {
      emitter.emit("featurehover", null);
      hoverActive = false;
    }
  };

  map.on("click", onClick as never);
  map.on("mousemove", onMove as never);
  map.on("mouseout", onLeave as never);
  return () => {
    requestSeq++;
    map.off("click", onClick as never);
    map.off("mousemove", onMove as never);
    map.off("mouseout", onLeave as never);
  };
}
