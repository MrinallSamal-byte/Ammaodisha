import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";
import { CITY_CENTER, CITY_MAX_BOUNDS, CITY_MIN_ZOOM, CITY_ZOOM, MAP_STYLE, SEVERITY } from "../services/constants";
import { t, useLang } from "../services/i18n";
import { createMarkerPlacements } from "../services/map-markers";
import { createCoverageData, getBounds, type BoundsTuple, type LngLatTuple } from "../services/map-coverage";
import type { FeatureCollection, MultiPolygon, Point, Polygon } from "geojson";
import type { CityBoundaryFeatureCollection, GarbageReport, WardFeatureCollection, WardFeatureProperties } from "../types/domain";

interface MapViewProps {
  reports: GarbageReport[];
  cityBoundary: CityBoundaryFeatureCollection;
  wardBoundaries: WardFeatureCollection;
  onSelectReport: (report: GarbageReport) => void;
  onSelectWard: (wardNumber: number) => void;
  focusWardNumber: number | null;
  focusRequestId: number;
  onMapReady?: () => void;
  /** False while the parent shows the list view (map stays mounted, hidden). */
  visible?: boolean;
  onLoadError?: (failed: boolean) => void;
  onOpenList?: () => void;
  totalReportCount?: number;
}

interface ReportPointProperties {
  address: string;
  isFresh: boolean;
  isPriority: boolean;
  reportId: string;
  severity: string;
  severityColor: string;
  severitySize: number;
  status: string;
  wardNumber: number;
}

interface WardRenderProperties extends WardFeatureProperties {
  report_count: number;
  visible_report_count: number;
}

interface HoverWard {
  assemblyConstituency?: string | null;
  reportCount: number;
  wardName: string;
  wardNumber: number;
  zone?: string | null;
}

interface TapWardChip {
  activeReportCount: number;
  wardName: string;
  wardNumber: number;
}

type ReportPointCollection = FeatureCollection<Point, ReportPointProperties>;
type WardRenderCollection = FeatureCollection<Polygon | MultiPolygon, WardRenderProperties>;

const REPORT_SOURCE_ID = "report-points";
const WARD_SOURCE_ID = "wards";
const MASK_SOURCE_ID = "city-mask";
const BORDER_SOURCE_ID = "city-border";
const CLUSTER_LAYER_ID = "report-clusters";
const CLUSTER_COUNT_LAYER_ID = "report-cluster-count";
const PRIORITY_REPORT_LAYER_ID = "report-priority-pulse";
const REPORT_LAYER_ID = "report-points-unclustered";
const WARD_FILL_LAYER_ID = "wards-fill";
const WARD_LINE_LAYER_ID = "wards-line";
const WARD_LABEL_LAYER_ID = "wards-label";
const CLUSTER_HINT_KEY = "nk_cluster_hint_seen";
const FRESH_REPORT_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAP_LEGEND_SEVERITIES: GarbageReport["severity"][] = ["small", "medium", "large", "massive"];
/* Keep in step with the CSS sheet breakpoint (720px) so the map padding and
   sheet layout never disagree in the 720–767px band. */
const MOBILE_BREAKPOINT_PX = 720;

function motionDuration(ms: number) {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms;
}
const HOVER_MOVE_THROTTLE_MS = 32;

function shouldShowClusterHint() {
  try {
    return localStorage.getItem("nk_intro_seen") !== "1" && localStorage.getItem(CLUSTER_HINT_KEY) !== "1";
  } catch {
    return true;
  }
}

function markClusterHintSeen() {
  try {
    localStorage.setItem(CLUSTER_HINT_KEY, "1");
  } catch {
    // Ignore storage write failures.
  }
}

function getSeverityMapRadius(severityKey: GarbageReport["severity"]) {
  if (severityKey === "small") return 7;
  if (severityKey === "medium") return 9;
  if (severityKey === "large") return 11;
  return 14;
}

function createReportPointData(reports: GarbageReport[], wardBoundaries: WardFeatureCollection): ReportPointCollection {
  return {
    type: "FeatureCollection",
    features: createMarkerPlacements(reports, wardBoundaries).map(({ report, latitude, longitude }) => {
      const severity = SEVERITY[report.severity] ?? SEVERITY.medium;
      return {
        type: "Feature",
        geometry: {
          type: "Point",
          coordinates: [longitude, latitude]
        },
        properties: {
          address: report.address,
          isFresh: Date.now() - new Date(report.created_at).getTime() < FRESH_REPORT_WINDOW_MS,
          isPriority: report.status !== "resolved" && (report.severity === "large" || report.severity === "massive"),
          reportId: report.id,
          severity: report.severity,
          severityColor: severity.color,
          severitySize: getSeverityMapRadius(report.severity),
          status: report.status,
          wardNumber: Number(report.ward_number)
        }
      };
    })
  };
}

function getWardReportCounts(reports: GarbageReport[]) {
  const active = new Map<number, number>();
  const visible = new Map<number, number>();

  reports.forEach((report) => {
    const wardNumber = Number(report.ward_number);
    if (!Number.isFinite(wardNumber)) return;

    visible.set(wardNumber, (visible.get(wardNumber) ?? 0) + 1);
    if (report.status !== "resolved") {
      active.set(wardNumber, (active.get(wardNumber) ?? 0) + 1);
    }
  });

  return { active, visible };
}

function createWardRenderData(reports: GarbageReport[], wardBoundaries: WardFeatureCollection): WardRenderCollection {
  const counts = getWardReportCounts(reports);

  return {
    type: "FeatureCollection",
    features: wardBoundaries.features.map((feature) => {
      const wardNumber = Number(feature.properties.ward_number);
      return {
        ...feature,
        id: wardNumber,
        properties: {
          ...feature.properties,
          report_count: counts.active.get(wardNumber) ?? 0,
          visible_report_count: counts.visible.get(wardNumber) ?? 0
        }
      };
    })
  };
}

function getFeatureBounds(feature: WardFeatureCollection["features"][number]): BoundsTuple | null {
  const points: LngLatTuple[] = [];
  const polygons = feature.geometry.type === "Polygon" ? [feature.geometry.coordinates] : feature.geometry.coordinates;

  polygons.forEach((polygon) => {
    polygon.forEach((ring) => {
      ring.forEach(([lng, lat]) => {
        if (Number.isFinite(lng) && Number.isFinite(lat)) {
          points.push([lng, lat]);
        }
      });
    });
  });

  if (!points.length) return null;
  return getBounds(points);
}

export function MapView({
  reports,
  cityBoundary,
  wardBoundaries,
  onSelectReport,
  onSelectWard,
  focusWardNumber,
  focusRequestId,
  onMapReady,
  visible = true,
  onLoadError,
  onOpenList,
  totalReportCount
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const onSelectReportRef = useRef(onSelectReport);
  const onSelectWardRef = useRef(onSelectWard);
  const onMapReadyRef = useRef(onMapReady);
  const hoverWardIdRef = useRef<number | null>(null);
  const lastHoverMoveAtRef = useRef(0);
  const reportsByIdRef = useRef(new Map<string, GarbageReport>());
  const reportPointDataRef = useRef<ReportPointCollection>({ type: "FeatureCollection", features: [] });
  const wardRenderDataRef = useRef<WardRenderCollection>({ type: "FeatureCollection", features: [] });
  const [mapReady, setMapReady] = useState(false);
  const [mapLoadError, setMapLoadError] = useState(false);
  useEffect(() => {
    onLoadError?.(mapLoadError);
  }, [mapLoadError, onLoadError]);

  // Keep-mounted-hidden: MapLibre measures a 0×0 canvas while display:none,
  // so resize when we become visible again; the ResizeObserver covers
  // viewport/orientation changes while visible.
  useEffect(() => {
    if (visible) mapRef.current?.resize();
  }, [visible]);
  useEffect(() => {
    if (!mapReady) return;
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(() => mapRef.current?.resize());
    observer.observe(container);
    return () => observer.disconnect();
  }, [mapReady]);
  const [mapRetryNonce, setMapRetryNonce] = useState(0);
  const [showClusterHint, setShowClusterHint] = useState(shouldShowClusterHint);
  const [hoverWard, setHoverWard] = useState<HoverWard | null>(null);
  const [tapWardChip, setTapWardChip] = useState<TapWardChip | null>(null);
  useLang();
  const tapWardChipTimerRef = useRef<number | null>(null);
  const reportPointData = useMemo(() => createReportPointData(reports, wardBoundaries), [reports, wardBoundaries]);
  const wardRenderData = useMemo(() => createWardRenderData(reports, wardBoundaries), [reports, wardBoundaries]);
  const coverageData = useMemo(() => createCoverageData(wardBoundaries, cityBoundary), [cityBoundary, wardBoundaries]);
  const activeReportCount = useMemo(() => reports.filter((report) => report.status !== "resolved").length, [reports]);
  const visibleReportCount = totalReportCount ?? reports.length;

  useEffect(() => {
    onSelectReportRef.current = onSelectReport;
    onSelectWardRef.current = onSelectWard;
    onMapReadyRef.current = onMapReady;
  }, [onMapReady, onSelectReport, onSelectWard]);

  useEffect(() => {
    reportPointDataRef.current = reportPointData;
  }, [reportPointData]);

  useEffect(() => {
    wardRenderDataRef.current = wardRenderData;
  }, [wardRenderData]);

  useEffect(() => {
    reportsByIdRef.current = new Map(reports.map((report) => [report.id, report]));
  }, [reports]);

  useEffect(() => {
    if (!showClusterHint) return;
    const timer = window.setTimeout(() => {
      setShowClusterHint(false);
      markClusterHintSeen();
    }, 12000);
    return () => window.clearTimeout(timer);
  }, [showClusterHint]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    let cancelled = false;
    let map: MapLibreMap | null = null;
    let styleLoaded = false;

    void import("maplibre-gl").then(({ default: maplibre }) => {
      if (cancelled || !containerRef.current) return;

      map = new maplibre.Map({
        container: containerRef.current,
        style: MAP_STYLE,
        center: [CITY_CENTER.longitude, CITY_CENTER.latitude],
        zoom: CITY_ZOOM,
        minZoom: CITY_MIN_ZOOM,
        maxBounds: CITY_MAX_BOUNDS,
        renderWorldCopies: false,
        attributionControl: false
      });
      mapRef.current = map;
      map.addControl(new maplibre.NavigationControl({ showCompass: false }), "bottom-right");
      map.addControl(new maplibre.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true }), "bottom-right");
      map.addControl(new maplibre.AttributionControl({ compact: true }), "bottom-right");
      map.on("error", () => {
        if (!cancelled && !styleLoaded) setMapLoadError(true);
      });
      map.on("load", () => {
        if (!map) return;
        styleLoaded = true;
        map.fitBounds(coverageData.bounds, {
          duration: 0,
          maxZoom: CITY_ZOOM,
          padding:
            window.innerWidth < MOBILE_BREAKPOINT_PX
              ? { top: 28, right: 20, bottom: 104, left: 20 }
              : { top: 38, right: 64, bottom: 96, left: 64 }
        });
        map.addSource(MASK_SOURCE_ID, { type: "geojson", data: coverageData.mask });
        map.addSource(BORDER_SOURCE_ID, { type: "geojson", data: coverageData.border });
        map.addSource(WARD_SOURCE_ID, { type: "geojson", data: wardRenderDataRef.current });
        map.addSource(REPORT_SOURCE_ID, {
          type: "geojson",
          data: reportPointDataRef.current,
          cluster: true,
          clusterMaxZoom: 14,
          clusterRadius: 50
        });
        map.addLayer({
          id: "city-mask-fill",
          type: "fill",
          source: MASK_SOURCE_ID,
          paint: {
            "fill-color": "#e5e7eb",
            "fill-opacity": 0.56
          }
        });
        map.addLayer({
          id: "city-border-line",
          type: "line",
          source: BORDER_SOURCE_ID,
          paint: {
            "line-color": "#ef4444",
            "line-dasharray": [3, 2],
            "line-opacity": 0.56,
            "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1.5, 13, 2.3]
          }
        });
        map.addLayer({
          id: WARD_FILL_LAYER_ID,
          type: "fill",
          source: WARD_SOURCE_ID,
          paint: {
            "fill-color": [
              "case",
              ["boolean", ["feature-state", "hover"], false],
              "rgba(220,38,38,0.15)",
              [
                "interpolate",
                ["linear"],
                ["get", "report_count"],
                0,
                "rgba(0,0,0,0)",
                1,
                "rgba(249,115,22,0.05)",
                4,
                "rgba(249,115,22,0.08)",
                10,
                "rgba(239,68,68,0.13)",
                18,
                "rgba(127,29,29,0.18)"
              ]
            ]
          }
        });
        map.addLayer({
          id: WARD_LINE_LAYER_ID,
          type: "line",
          source: WARD_SOURCE_ID,
          paint: {
            "line-color": [
              "case",
              ["boolean", ["feature-state", "hover"], false],
              "rgba(220,38,38,0.42)",
              "rgba(15,23,32,0.08)"
            ],
            "line-width": ["case", ["boolean", ["feature-state", "hover"], false], 2.2, 0.75]
          }
        });
        map.addLayer({
          id: WARD_LABEL_LAYER_ID,
          type: "symbol",
          source: WARD_SOURCE_ID,
          minzoom: 13,
          layout: {
            "text-allow-overlap": false,
            "text-anchor": "center",
            "text-field": ["concat", "Ward ", ["to-string", ["get", "ward_number"]]],
            "text-font": ["Open Sans Regular", "Arial Unicode MS Regular"],
            "text-size": 10
          },
          paint: {
            "text-color": "rgba(15,23,32,0.38)",
            "text-halo-color": "rgba(255,255,255,0.92)",
            "text-halo-width": 1.4
          }
        });
        map.addLayer({
          id: PRIORITY_REPORT_LAYER_ID,
          type: "circle",
          source: REPORT_SOURCE_ID,
          filter: ["all", ["!", ["has", "point_count"]], ["==", ["get", "isPriority"], true]],
          paint: {
            "circle-color": ["get", "severityColor"],
            "circle-radius": ["+", ["get", "severitySize"], 18],
            "circle-opacity": 0.14,
            "circle-stroke-width": 0
          }
        });
        map.addLayer({
          id: CLUSTER_LAYER_ID,
          type: "circle",
          source: REPORT_SOURCE_ID,
          filter: ["has", "point_count"],
          paint: {
            "circle-color": [
              "step",
              ["get", "point_count"],
              "#f97316",
              5,
              "#ef4444",
              15,
              "#7f1d1d",
              30,
              "#dc2626",
              60,
              "#641313"
            ],
            "circle-radius": [
              "step",
              ["get", "point_count"],
              18,
              5,
              22,
              15,
              28,
              30,
              34
            ],
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 3,
            "circle-opacity": 0.92
          }
        });
        map.addLayer({
          id: CLUSTER_COUNT_LAYER_ID,
          type: "symbol",
          source: REPORT_SOURCE_ID,
          filter: ["has", "point_count"],
          layout: {
            "text-field": ["get", "point_count_abbreviated"],
            "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
            "text-size": 12
          },
          paint: {
            "text-color": "#ffffff"
          }
        });
        map.addLayer({
          id: REPORT_LAYER_ID,
          type: "circle",
          source: REPORT_SOURCE_ID,
          filter: ["!", ["has", "point_count"]],
          paint: {
            "circle-color": ["get", "severityColor"],
            "circle-radius": ["get", "severitySize"],
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 2.5,
            "circle-opacity": 1
          }
        });
        map.on("click", CLUSTER_LAYER_ID, (event) => {
          if (map?.queryRenderedFeatures(event.point, { layers: [REPORT_LAYER_ID] }).length) return;
          const feature = map?.queryRenderedFeatures(event.point, { layers: [CLUSTER_LAYER_ID] })[0];
          const clusterId = Number(feature?.properties?.cluster_id);
          if (!map || !Number.isFinite(clusterId) || feature?.geometry.type !== "Point") return;
          const source = map.getSource(REPORT_SOURCE_ID) as GeoJSONSource | undefined;
          void source?.getClusterExpansionZoom(clusterId).then((zoom) => {
            if (!map || feature.geometry.type !== "Point") return;
            map.flyTo({
              center: feature.geometry.coordinates as [number, number],
              duration: motionDuration(600),
              zoom: Math.min(zoom + 1, 17)
            });
          });
        });
        map.on("click", REPORT_LAYER_ID, (event) => {
          const reportId = String(event.features?.[0]?.properties?.reportId ?? "");
          const report = reportsByIdRef.current.get(reportId);
          if (report) onSelectReportRef.current(report);
        });
        map.on("click", WARD_FILL_LAYER_ID, (event) => {
          if (map?.queryRenderedFeatures(event.point, { layers: [CLUSTER_LAYER_ID, REPORT_LAYER_ID] }).length) return;
          const feature = event.features?.[0];
          const wardNumber = Number(feature?.properties?.ward_number);
          if (!wardNumber) return;

          const isMobile = window.innerWidth < MOBILE_BREAKPOINT_PX;
          if (isMobile) {
            // Preview first: show the ward chip and let the user choose via
            // its "View ward" button instead of force-navigating after 320ms.
            if (tapWardChipTimerRef.current != null) window.clearTimeout(tapWardChipTimerRef.current);
            setTapWardChip({
              wardName: String(feature?.properties?.ward_name ?? `Ward ${wardNumber}`),
              wardNumber,
              activeReportCount: Number(feature?.properties?.report_count ?? 0)
            });
            tapWardChipTimerRef.current = window.setTimeout(() => setTapWardChip(null), 6000);
          } else {
            onSelectWardRef.current(wardNumber);
          }
        });
        map.on("mousemove", WARD_FILL_LAYER_ID, (event) => {
          const now = Date.now();
          if (now - lastHoverMoveAtRef.current < HOVER_MOVE_THROTTLE_MS) return;
          lastHoverMoveAtRef.current = now;
          const feature = event.features?.[0];
          const wardNumber = Number(feature?.properties?.ward_number);
          if (!map || !Number.isFinite(wardNumber)) return;

          if (hoverWardIdRef.current !== wardNumber) {
            if (hoverWardIdRef.current != null) {
              map.setFeatureState({ source: WARD_SOURCE_ID, id: hoverWardIdRef.current }, { hover: false });
            }
            hoverWardIdRef.current = wardNumber;
            map.setFeatureState({ source: WARD_SOURCE_ID, id: wardNumber }, { hover: true });
          }

          setHoverWard({
            assemblyConstituency: typeof feature?.properties?.assembly_constituency === "string" ? feature.properties.assembly_constituency : null,
            reportCount: Number(feature?.properties?.visible_report_count ?? 0),
            wardName: String(feature?.properties?.ward_name ?? `Ward ${wardNumber}`),
            wardNumber,
            zone: typeof feature?.properties?.zone === "string" ? feature.properties.zone : null
          });
        });
        map.on("mouseleave", WARD_FILL_LAYER_ID, () => {
          if (!map) return;
          if (hoverWardIdRef.current != null) {
            map.setFeatureState({ source: WARD_SOURCE_ID, id: hoverWardIdRef.current }, { hover: false });
          }
          hoverWardIdRef.current = null;
          setHoverWard(null);
        });
        [CLUSTER_LAYER_ID, REPORT_LAYER_ID, WARD_FILL_LAYER_ID].forEach((layerId) => {
          map?.on("mouseenter", layerId, () => {
            map?.getCanvas().style.setProperty("cursor", "pointer");
          });
          map?.on("mouseleave", layerId, () => {
            map?.getCanvas().style.setProperty("cursor", "");
          });
        });
        setMapReady(true);
        onMapReadyRef.current?.();
      });
    }).catch(() => {
      if (!cancelled) setMapLoadError(true);
    });

    return () => {
      cancelled = true;
      map?.remove();
      setMapReady(false);
      mapRef.current = null;
      if (tapWardChipTimerRef.current != null) {
        window.clearTimeout(tapWardChipTimerRef.current);
        tapWardChipTimerRef.current = null;
      }
    };
  }, [coverageData, mapRetryNonce, wardBoundaries]);

  useEffect(() => {
    const source = mapRef.current?.getSource(REPORT_SOURCE_ID) as GeoJSONSource | undefined;
    if (!mapReady || !source) return;
    source.setData(reportPointData);
  }, [mapReady, reportPointData]);

  useEffect(() => {
    const source = mapRef.current?.getSource(WARD_SOURCE_ID) as GeoJSONSource | undefined;
    if (!mapReady || !source) return;
    source.setData(wardRenderData);
  }, [mapReady, wardRenderData]);

  useEffect(() => {
    if (!mapReady || !visible) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => {
      const map = mapRef.current;
      if (!map?.isStyleLoaded() || !map.getLayer(PRIORITY_REPORT_LAYER_ID)) return;
      const progress = (Date.now() % 1900) / 1900;
      map.setPaintProperty(PRIORITY_REPORT_LAYER_ID, "circle-radius", ["+", ["get", "severitySize"], 12 + progress * 20]);
      map.setPaintProperty(PRIORITY_REPORT_LAYER_ID, "circle-opacity", 0.18 * (1 - progress));
    }, 120);
    return () => window.clearInterval(timer);
  }, [mapReady, visible]);

  useEffect(() => {
    const map = mapRef.current;
    // `mapReady` is a dependency so a ward deep link still zooms once the map loads.
    // `visible` defers the fit while the list view covers the (0×0) map.
    if (!map || !mapReady || !visible || focusWardNumber == null) return;

    const feature = wardBoundaries.features.find(
      (item) => Number(item.properties?.ward_number) === focusWardNumber
    );
    if (!feature) return;

    const bounds = getFeatureBounds(feature);
    if (!bounds) return;

    const isMobile = window.innerWidth < MOBILE_BREAKPOINT_PX;
    map.fitBounds(
      bounds,
      {
        duration: motionDuration(700),
        maxZoom: 14.5,
        padding: isMobile
          ? { top: 28, right: 20, bottom: 190, left: 20 }
          : { top: 36, right: 56, bottom: 220, left: 56 }
      }
    );
  }, [focusWardNumber, focusRequestId, mapReady, visible, wardBoundaries]);

  function handleMapRetry() {
    setMapLoadError(false);
    setMapReady(false);
    setMapRetryNonce((nonce) => nonce + 1);
  }

  return (
    <div className="map-shell" role="region" aria-label={t("aria.mapRegion")}>
      <div className="map-canvas" ref={containerRef} />
      {mapLoadError && (
        <div className="map-shell map-loading-shell" role="alert">
          <div className="map-loading-pill">
            {t("map.loadFailed")}
            <button type="button" onClick={handleMapRetry}>{t("action.retry")}</button>
            {onOpenList && <button type="button" onClick={onOpenList}>{t("action.openList")}</button>}
          </div>
        </div>
      )}
      <div className="map-stats-pill" aria-label={t("aria.mapStats")}>
        <span>
          <strong>{activeReportCount}</strong>
          {t("stats.active")}
        </span>
        <i aria-hidden="true" />
        <span>
          <strong>{visibleReportCount}</strong>
          {t("stats.reportsLabel")}
        </span>
      </div>
      <div className="map-legend" aria-label={t("aria.mapLegend")}>
        <span>{t("filters.severity")}</span>
        {MAP_LEGEND_SEVERITIES.map((severityKey) => (
          <em key={severityKey}>
            <i style={{ background: SEVERITY[severityKey].color }} aria-hidden="true" />
            {t(`severity.${severityKey}`)}
          </em>
        ))}
        <em>
          <i className="map-legend-cluster" aria-hidden="true" />
          {t("map.clusterLegend")}
        </em>
      </div>
      {hoverWard && (
        <div className="map-ward-tooltip" aria-hidden="true">
          <strong>{hoverWard.wardName}</strong>
          <span>
            {t("ward.label", { ward: hoverWard.wardNumber })}
            {hoverWard.zone ? ` · ${hoverWard.zone}` : ""}
          </span>
          {hoverWard.assemblyConstituency && (
            <small>{hoverWard.assemblyConstituency}</small>
          )}
          <em>{t("map.reportsCount", { count: hoverWard.reportCount })}</em>
        </div>
      )}
      {/* No hover live-region: mousemove would stream ward names at SR
          users (throttled to 32ms). The same data is in the List view. */}
      {tapWardChip && (
        <div className="map-ward-tap-chip" aria-live="polite" aria-atomic="true">
          <strong>{tapWardChip.wardName || t("ward.label", { ward: tapWardChip.wardNumber })}</strong>
          <em>
            {tapWardChip.activeReportCount === 1
              ? t("map.oneActiveReport", { count: tapWardChip.activeReportCount })
              : t("map.manyActiveReports", { count: tapWardChip.activeReportCount })}
          </em>
          <button
            type="button"
            className="map-ward-tap-chip-action"
            onClick={() => {
              if (tapWardChipTimerRef.current != null) window.clearTimeout(tapWardChipTimerRef.current);
              tapWardChipTimerRef.current = null;
              const wardNumber = tapWardChip.wardNumber;
              setTapWardChip(null);
              onSelectWard(wardNumber);
            }}
          >
            {t("map.viewWard")}
          </button>
        </div>
      )}
      {showClusterHint && (
        <div className="map-cluster-hint" aria-label={t("aria.clusterHint")}>
          {t("map.clusterHint")}
        </div>
      )}
    </div>
  );
}
