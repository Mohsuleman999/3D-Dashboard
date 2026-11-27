import {
  AmbientLight,
  DirectionalLight,
  LayerExtension,
  LightingEffect,
} from '@deck.gl/core';
import { GeoJsonLayer, TextLayer } from '@deck.gl/layers';
import { MapboxOverlay } from '@deck.gl/mapbox';
import {
  Box,
  Layers,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import * as maplibregl from 'maplibre-gl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MetricKey, StateAggregation } from '../types/sales';
import {
  formatMetricValue,
  getMetricValue,
  METRIC_DEFINITIONS,
  MONTHS_FULL,
  MONTHS_SHORT,
} from '../utils/salesData';
import type { UsStateFeature } from '../utils/usStatesGeo';
import { getUsStatesGeoJson } from '../utils/usStatesGeo';

interface USChoroplethMapProps {
  stateAggregations: Map<string, StateAggregation>;
  globalMonthlyMax: Record<MetricKey, number>;
  metric: MetricKey;
  selectedState: string;
  onSelectState: (state: string) => void;
  is3D: boolean;
  onToggle3D: (next: boolean) => void;
  activeMonth: number | null;
  onChangeActiveMonth: (month: number | null) => void;
  isPlaying: boolean;
  isDark: boolean;
  onTogglePlay: () => void;
  onResetTimeline: () => void;
  resetSignal: number;
}

interface HoverInfo {
  x: number;
  y: number;
  stateName: string;
  abbr: string;
  data: StateAggregation;
}

type FocusRegion = 'ALL' | 'CONUS' | 'AK' | 'HI';

const MAX_ELEVATION_METERS = 460_000;

// 5-stop minimalist warm orange choropleth palette (RGB 0..255)
const COLOR_STOPS: Array<[number, number, number]> = [
  [255, 245, 235], // #FFF5EB very light warm cream
  [254, 215, 170], // #FED7AA soft apricot
  [251, 146, 60],  // #FB923C vibrant orange
  [234, 88, 12],   // #EA580C executive burnt orange
  [154, 52, 18],   // #9A3412 deep terracotta orange
];

function interpolateOrangeRgb(t: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (COLOR_STOPS.length - 1);
  const idx = Math.min(COLOR_STOPS.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const c0 = COLOR_STOPS[idx];
  const c1 = COLOR_STOPS[idx + 1];
  return [
    Math.round(c0[0] + (c1[0] - c0[0]) * frac),
    Math.round(c0[1] + (c1[1] - c0[1]) * frac),
    Math.round(c0[2] + (c1[2] - c0[2]) * frac),
  ];
}

// Lightweight geographic graticule lines so MapLibre renders a crisp white executive canvas with zero external tile failures
function createGraticuleGeoJson() {
  const features: Array<{
    type: 'Feature';
    geometry: { type: 'LineString'; coordinates: Array<[number, number]> };
    properties: Record<string, never>;
  }> = [];

  for (let lat = 15; lat <= 75; lat += 10) {
    const coords: Array<[number, number]> = [];
    for (let lon = -188; lon <= -60; lon += 4) {
      coords.push([lon, lat]);
    }
    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: coords },
      properties: {},
    });
  }

  for (let lon = -180; lon <= -60; lon += 15) {
    const coords: Array<[number, number]> = [];
    for (let lat = 15; lat <= 75; lat += 3) {
      coords.push([lon, lat]);
    }
    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: coords },
      properties: {},
    });
  }

  return {
    type: 'FeatureCollection' as const,
    features,
  };
}

const MINIMAL_WHITE_MAP_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  name: 'Minimalist Executive White',
  sources: {
    graticule: {
      type: 'geojson',
      data: createGraticuleGeoJson(),
    },
  },
  layers: [
    {
      id: 'canvas-background',
      type: 'background',
      paint: {
        'background-color': '#fafafa',
      },
    },
    {
      id: 'graticule-lines',
      type: 'line',
      source: 'graticule',
      paint: {
        'line-color': '#e2e8f0',
        'line-width': 0.75,
        'line-opacity': 0.65,
      },
    },
  ],
};

function easeInOutCubic(x: number): number {
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * Custom Deck.gl extension for SolidPolygonLayer:
 * - Keeps 3D state top faces in their exact unclipped 2D choropleth fill color.
 * - Renders extruded vertical side walls in crisp shaded white for clear 3D depth.
 * - Filters wireframe lines so only the top perimeter rim outlines each elevated state.
 */
class WhiteWallsExtension extends LayerExtension {
  static extensionName = 'WhiteWallsExtension';

  getShaders() {
    return {
      inject: {
        'vs:#decl': `
          out float vTopEdgeFactor;
        `,
        'vs:#main-end': `
          #ifdef IS_SIDE_VERTEX
            vTopEdgeFactor = positions.y;
            if (solidPolygon.extruded && !solidPolygon.isWireframe) {
              vec4 _wallCommonPos;
              vec3 _wallPos = props.positions;
              _wallPos.z += props.elevations * solidPolygon.elevationScale;
              project_position_to_clipspace(_wallPos, props.positions64Low, vec3(0.), _wallCommonPos);
              vec3 _wallNormal = project_offset_normal(props.normal);
              vec3 _litWall = lighting_getLightColor(
                vec3(0.97, 0.975, 0.985),
                project.cameraPosition,
                _wallCommonPos.xyz,
                _wallNormal
              );
              vColor = vec4(clamp(_litWall, vec3(0.76, 0.79, 0.84), vec3(1.0)), fillColors.a * layer.opacity);
            } else if (solidPolygon.extruded && solidPolygon.isWireframe) {
              vColor = vec4(lineColors.rgb, lineColors.a * layer.opacity);
            }
          #else
            vTopEdgeFactor = 1.0;
            if (solidPolygon.extruded && !solidPolygon.isWireframe) {
              vColor = vec4(fillColors.rgb, fillColors.a * layer.opacity);
            }
          #endif
        `,
        'fs:#decl': `
          in float vTopEdgeFactor;
        `,
        'fs:DECKGL_FILTER_COLOR': `
          if (solidPolygon.extruded && solidPolygon.isWireframe && vTopEdgeFactor < 0.995) {
            discard;
          }
        `,
      },
    };
  }
}

const whiteWallsExtension = new WhiteWallsExtension();

export function USChoroplethMap({
  stateAggregations,
  globalMonthlyMax,
  metric,
  selectedState,
  onSelectState,
  is3D,
  onToggle3D,
  activeMonth,
  onChangeActiveMonth,
  isPlaying,
  isDark,
  onTogglePlay,
  onResetTimeline,
  resetSignal,
}: USChoroplethMapProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);

  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);
  const [hoveredStateName, setHoveredStateName] = useState<string | null>(null);
  const [focusRegion, setFocusRegion] = useState<FocusRegion>('ALL');

  const statesGeoJson = useMemo(() => getUsStatesGeoJson(), []);

  // Compute elevation/color upper bound:
  // During timeline month inspection/playback, strictly preserve the global monthly max across all 12 months
  const scaleMax = useMemo(() => {
    if (activeMonth !== null) {
      return Math.max(1, globalMonthlyMax[metric]);
    }
    let maxVal = 1;
    for (const s of stateAggregations.values()) {
      const v = getMetricValue(s, metric);
      if (v > maxVal) maxVal = v;
    }
    return maxVal;
  }, [activeMonth, globalMonthlyMax, metric, stateAggregations]);

  // Mutable animation refs so 60fps Deck.gl updates happen smoothly without React re-renders
  const targetValuesRef = useRef<Record<string, number>>({});
  const displayedValuesRef = useRef<Record<string, number>>({});
  const targetExtrusionRef = useRef<number>(is3D ? 1 : 0);
  const currentExtrusionRef = useRef<number>(is3D ? 1 : 0);
  const scaleMaxRef = useRef<number>(scaleMax);
  const selectedStateRef = useRef<string>(selectedState);
  const hoveredStateRef = useRef<string | null>(hoveredStateName);
  const stateAggRef = useRef<Map<string, StateAggregation>>(stateAggregations);
  const isDarkRef = useRef<boolean>(isDark);
  const onSelectStateRef = useRef(onSelectState);
  const animVersionRef = useRef(0);
  const rafIdRef = useRef<number | null>(null);

  stateAggRef.current = stateAggregations;
  scaleMaxRef.current = scaleMax;
  selectedStateRef.current = selectedState;
  hoveredStateRef.current = hoveredStateName;
  isDarkRef.current = isDark;
  onSelectStateRef.current = onSelectState;

  // Lighting setup calibrated for shaded white 3D side walls
  const lightingEffect = useMemo(() => {
    const ambient = new AmbientLight({
      color: [255, 255, 255],
      intensity: 0.78,
    });
    const keyLight = new DirectionalLight({
      color: [255, 255, 255],
      intensity: 0.65,
      direction: [-1.4, -2.2, -1.2],
    });
    const fillLight = new DirectionalLight({
      color: [226, 232, 240],
      intensity: 0.35,
      direction: [2.0, 1.2, -1.0],
    });
    return new LightingEffect({ ambient, keyLight, fillLight });
  }, []);

  const polygonSubLayerProps = useMemo(
    () => ({
      'polygons-fill': {
        extensions: [whiteWallsExtension],
      },
    }),
    [],
  );

  const buildDeckLayers = useCallback(() => {
    const extFactor = currentExtrusionRef.current;
    const isExtruded = extFactor > 0.002;
    const maxScale = Math.max(1, scaleMaxRef.current);
    const activeSelect = selectedStateRef.current;
    const activeHover = hoveredStateRef.current;
    const displayed = displayedValuesRef.current;
    const version = animVersionRef.current;
    const dark = isDarkRef.current;

    const polygonLayer = new GeoJsonLayer({
      id: 'us-states-choropleth',
      data: statesGeoJson,
      pickable: true,
      stroked: true,
      filled: true,
      extruded: isExtruded,
      wireframe: isExtruded,
      _subLayerProps: polygonSubLayerProps,
      material: {
        ambient: 0.85,
        diffuse: 0.6,
        shininess: 4,
        specularColor: [255, 255, 255],
      },
      lineWidthUnits: 'pixels',
      getLineWidth: (d) => {
        const feat = d as UsStateFeature;
        const name = feat.properties.name;
        if (name === activeSelect) return 2.6;
        if (name === activeHover) return 2.2;
        return 1.0;
      },
      getLineColor: (d) => {
        const feat = d as UsStateFeature;
        const name = feat.properties.name;
        if (name === activeSelect) return dark ? [255, 255, 255, 255] : [15, 23, 42, 255];
        if (name === activeHover) return dark ? [251, 146, 60, 255] : [124, 45, 18, 255];
        return isExtruded
          ? dark
            ? [100, 116, 139, 190]
            : [148, 163, 184, 175]
          : dark
            ? [51, 65, 85, 230]
            : [203, 213, 225, 230];
      },
      getFillColor: (d) => {
        const feat = d as UsStateFeature;
        const name = feat.properties.name;
        const val = displayed[name] ?? 0;
        const t = Math.min(1, Math.max(0, val / maxScale));
        const [r, g, b] = interpolateOrangeRgb(t);
        if (activeSelect !== 'ALL' && name !== activeSelect) {
          const base = dark ? [30, 41, 59] : [241, 245, 249];
          return [
            Math.round(r * 0.22 + base[0] * 0.78),
            Math.round(g * 0.22 + base[1] * 0.78),
            Math.round(b * 0.22 + base[2] * 0.78),
            245,
          ];
        }
        return [r, g, b, 245];
      },
      getElevation: (d) => {
        if (!isExtruded) return 0;
        const feat = d as UsStateFeature;
        const val = displayed[feat.properties.name] ?? 0;
        const ratio = Math.min(1, Math.max(0, val / maxScale));
        return ratio * MAX_ELEVATION_METERS * extFactor;
      },
      updateTriggers: {
        getFillColor: [version, activeSelect, maxScale, dark],
        getElevation: [version, extFactor, maxScale],
        getLineWidth: [activeSelect, activeHover],
        getLineColor: [activeSelect, activeHover, isExtruded, dark],
      },
      onHover: (info) => {
        const feat = info.object as UsStateFeature | undefined;
        if (feat && info.x !== undefined && info.y !== undefined) {
          const stateName = feat.properties.name;
          const agg = stateAggRef.current.get(stateName);
          if (agg) {
            setHoveredStateName(stateName);
            setHoverInfo({
              x: info.x,
              y: info.y,
              stateName,
              abbr: feat.properties.abbr,
              data: agg,
            });
            return;
          }
        }
        setHoveredStateName(null);
        setHoverInfo(null);
      },
      onClick: (info) => {
        const feat = info.object as UsStateFeature | undefined;
        if (feat) {
          const clicked = feat.properties.name;
          onSelectStateRef.current(
            selectedStateRef.current === clicked ? 'ALL' : clicked,
          );
        }
      },
    });

    const labelLayer = new TextLayer({
      id: 'us-states-abbr-labels',
      data: statesGeoJson.features,
      pickable: false,
      fontFamily: '"DM Sans", system-ui, sans-serif',
      fontWeight: 700,
      sizeUnits: 'pixels',
      getSize: (d: UsStateFeature) => {
        const smallStates = ['RI', 'DE', 'CT', 'NJ', 'MA', 'NH', 'VT', 'MD'];
        return smallStates.includes(d.properties.abbr) ? 9.5 : 11;
      },
      getText: (d: UsStateFeature) => d.properties.abbr,
      getPosition: (d: UsStateFeature) => {
        const [lon, lat] = d.properties.labelCoords;
        if (!isExtruded) return [lon, lat, 1200];
        const val = displayed[d.properties.name] ?? 0;
        const ratio = Math.min(1, Math.max(0, val / maxScale));
        const elev = ratio * MAX_ELEVATION_METERS * extFactor;
        return [lon, lat, elev + 6500];
      },
      getColor: (d: UsStateFeature) => {
        const name = d.properties.name;
        if (activeSelect !== 'ALL' && name !== activeSelect) {
          return dark ? [148, 163, 184, 170] : [100, 116, 139, 150];
        }
        return [15, 23, 42, 245];
      },
      getTextAnchor: 'middle',
      getAlignmentBaseline: 'center',
      fontSettings: { sdf: true },
      outlineWidth: 2.5,
      outlineColor: [255, 255, 255, 230],
      updateTriggers: {
        getPosition: [version, extFactor, maxScale],
        getColor: [activeSelect, dark],
      },
    });

    return [polygonLayer, labelLayer];
  }, [statesGeoJson, polygonSubLayerProps]);

  const frameRegion = useCallback(
    (region: FocusRegion, animate = true) => {
      const map = mapRef.current;
      if (!map) return;
      setFocusRegion(region);

      const pitch = is3D ? 48 : 0;
      const bearing = is3D ? -10 : 0;
      const duration = animate ? 750 : 0;

      if (region === 'ALL') {
        map.fitBounds(
          [
            [-172, 18.5],
            [-66.5, 69.5],
          ],
          { padding: { top: 32, bottom: 32, left: 28, right: 28 }, pitch, bearing, duration },
        );
      } else if (region === 'CONUS') {
        map.fitBounds(
          [
            [-125.5, 24.2],
            [-66.5, 49.6],
          ],
          { padding: { top: 30, bottom: 30, left: 30, right: 30 }, pitch, bearing, duration },
        );
      } else if (region === 'AK') {
        map.easeTo({
          center: [-152.0, 63.8],
          zoom: 3.4,
          pitch,
          bearing,
          duration,
        });
      } else if (region === 'HI') {
        map.easeTo({
          center: [-157.2, 20.6],
          zoom: 6.1,
          pitch,
          bearing,
          duration,
        });
      }
    },
    [is3D],
  );

  // Initialize MapLibre GL JS + Deck.gl MapboxOverlay once
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container) return;

    const map = new maplibregl.Map({
      container,
      style: MINIMAL_WHITE_MAP_STYLE,
      center: [-112.5, 44.5],
      zoom: 2.45,
      minZoom: 1.8,
      maxZoom: 9.5,
      maxPitch: 65,
      dragRotate: true,
      pitchWithRotate: true,
      touchZoomRotate: true,
      attributionControl: false,
    });

    map.addControl(
      new maplibregl.NavigationControl({
        visualizePitch: true,
        showCompass: true,
        showZoom: true,
      }),
      'bottom-right',
    );

    const overlay = new MapboxOverlay({
      interleaved: false,
      effects: [lightingEffect],
      layers: buildDeckLayers(),
    });

    map.addControl(overlay as unknown as maplibregl.IControl);
    mapRef.current = map;
    overlayRef.current = overlay;

    map.on('load', () => {
      const dark = isDarkRef.current;
      map.setPaintProperty(
        'canvas-background',
        'background-color',
        dark ? '#0b1120' : '#fafafa',
      );
      map.setPaintProperty(
        'graticule-lines',
        'line-color',
        dark ? '#1e293b' : '#e2e8f0',
      );
      map.fitBounds(
        [
          [-172, 18.5],
          [-66.5, 69.5],
        ],
        { padding: { top: 32, bottom: 32, left: 28, right: 28 }, duration: 0 },
      );
    });

    // Update cursor cleanly when hovering states
    const canvas = map.getCanvas();
    const handleMouseLeave = () => {
      setHoverInfo(null);
      setHoveredStateName(null);
    };
    canvas.addEventListener('mouseleave', handleMouseLeave);

    return () => {
      canvas.removeEventListener('mouseleave', handleMouseLeave);
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
      }
      map.removeControl(overlay as unknown as maplibregl.IControl);
      overlay.finalize();
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Animate 2D <-> 3D pitch & polygon extrusion + metric/timeline transitions at 60fps
  useEffect(() => {
    const nextTargets: Record<string, number> = {};
    for (const [stateName, agg] of stateAggregations.entries()) {
      nextTargets[stateName] = getMetricValue(agg, metric);
    }

    const hadInitialValues = Object.keys(displayedValuesRef.current).length > 0;
    if (!hadInitialValues) {
      displayedValuesRef.current = { ...nextTargets };
    }
    targetValuesRef.current = nextTargets;
    targetExtrusionRef.current = is3D ? 1 : 0;

    // Smoothly tilt MapLibre camera when toggling 2D / 3D
    const map = mapRef.current;
    if (map) {
      map.easeTo({
        pitch: is3D ? 48 : 0,
        bearing: is3D ? -10 : 0,
        duration: 680,
      });
    }

    const startExtrusion = currentExtrusionRef.current;
    const endExtrusion = targetExtrusionRef.current;
    const startValues = { ...displayedValuesRef.current };
    const startTime = performance.now();
    const durationMs =
      startExtrusion !== endExtrusion ? 620 : 380;

    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
    }

    const step = (now: number) => {
      const elapsed = now - startTime;
      const rawT = Math.min(1, elapsed / durationMs);
      const t = easeInOutCubic(rawT);

      currentExtrusionRef.current =
        startExtrusion + (endExtrusion - startExtrusion) * t;

      const nextDisplayed: Record<string, number> = {};
      for (const stateName of Object.keys(nextTargets)) {
        const sVal = startValues[stateName] ?? nextTargets[stateName];
        const eVal = nextTargets[stateName];
        nextDisplayed[stateName] = sVal + (eVal - sVal) * t;
      }
      displayedValuesRef.current = nextDisplayed;
      animVersionRef.current += 1;

      overlayRef.current?.setProps({
        layers: buildDeckLayers(),
      });

      if (rawT < 1) {
        rafIdRef.current = requestAnimationFrame(step);
      } else {
        rafIdRef.current = null;
      }
    };

    rafIdRef.current = requestAnimationFrame(step);
  }, [stateAggregations, metric, is3D, scaleMax, buildDeckLayers]);

  // Refresh border/selection highlight & theme colors immediately
  useEffect(() => {
    const map = mapRef.current;
    if (map && map.isStyleLoaded()) {
      map.setPaintProperty(
        'canvas-background',
        'background-color',
        isDark ? '#0b1120' : '#fafafa',
      );
      map.setPaintProperty(
        'graticule-lines',
        'line-color',
        isDark ? '#1e293b' : '#e2e8f0',
      );
    }
    overlayRef.current?.setProps({
      layers: buildDeckLayers(),
    });
  }, [selectedState, hoveredStateName, isDark, buildDeckLayers]);

  // Respond to external Reset View button
  useEffect(() => {
    if (resetSignal === 0) return;
    frameRegion('ALL', true);
  }, [resetSignal, frameRegion]);

  // Update cursor when hovering a state
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = hoveredStateName ? 'pointer' : 'grab';
  }, [hoveredStateName]);

  const metricDef = METRIC_DEFINITIONS[metric];

  return (
    <section
      aria-label="Interactive US States Sales Map"
      className="overflow-hidden rounded-xl border border-slate-200 bg-white transition-colors dark:border-slate-800 dark:bg-slate-900"
    >
      {/* Map Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-50">
              United States {metricDef.shortLabel} Geography
            </h2>
            {activeMonth !== null && (
              <span className="font-mono text-xs font-semibold text-orange-600 dark:text-orange-400">
                {MONTHS_FULL[activeMonth]} 2025
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            All 50 states ·{' '}
            {is3D
              ? '3D extruded state polygons (drag to pan, right-drag or Ctrl+drag to rotate & tilt)'
              : '2D choropleth intensity heatmap · Click any state to filter'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Geographic Quick Framing */}
          <div
            role="group"
            aria-label="Map region framing"
            className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            {(
              [
                { id: 'ALL', label: 'All 50' },
                { id: 'CONUS', label: 'Lower 48' },
                { id: 'AK', label: 'AK' },
                { id: 'HI', label: 'HI' },
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => frameRegion(btn.id, true)}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  focusRegion === btn.id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-50'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>

          {/* Map 2D / 3D Toggle */}
          <div
            role="group"
            aria-label="Map dimension mode"
            className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <button
              type="button"
              onClick={() => onToggle3D(false)}
              aria-pressed={!is3D}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-colors ${
                !is3D
                  ? 'bg-orange-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              2D Map
            </button>
            <button
              type="button"
              onClick={() => onToggle3D(true)}
              aria-pressed={is3D}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-colors ${
                is3D
                  ? 'bg-orange-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <Box className="h-3.5 w-3.5" />
              3D Extruded
            </button>
          </div>
        </div>
      </div>

      {/* Main Map Canvas Container */}
      <div className="relative h-[460px] w-full bg-[#fafafa] transition-colors dark:bg-[#0b1120] sm:h-[540px]">
        <div ref={mapContainerRef} className="h-full w-full" />

        {/* Scale Legend (Top Right) */}
        <div className="pointer-events-none absolute top-3.5 right-3.5 z-10 rounded-lg border border-slate-200/90 bg-white/95 px-3 py-2.5 shadow-sm dark:border-slate-700 dark:bg-slate-900/95">
          <div className="flex items-center justify-between gap-4 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
            <span>{metricDef.shortLabel} Scale</span>
            <span className="font-mono text-orange-600 tabular-nums dark:text-orange-400">
              {formatMetricValue(scaleMax, metric, true)}
            </span>
          </div>
          <div
            className="mt-1.5 h-2 w-40 rounded-full"
            style={{
              background:
                'linear-gradient(90deg, #fff5eb 0%, #fed7aa 25%, #fb923c 50%, #ea580c 75%, #9a3412 100%)',
            }}
          />
          <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
            <span>{metricDef.isCurrency ? '$0' : '0'}</span>
            <span>{formatMetricValue(scaleMax * 0.5, metric, true)}</span>
            <span>{formatMetricValue(scaleMax, metric, true)}</span>
          </div>
          {activeMonth !== null && (
            <div className="mt-1 text-[10px] text-slate-400 dark:text-slate-500">
              Locked 2025 monthly elevation scale
            </div>
          )}
        </div>

        {/* Selected State Quick Indicator (Top Left) */}
        {selectedState !== 'ALL' && (
          <div className="absolute top-3.5 left-3.5 z-10 flex items-center gap-2 rounded-lg border border-orange-200 bg-white/95 px-3 py-1.5 text-xs shadow-sm dark:border-orange-800/60 dark:bg-slate-900/95">
            <span className="font-medium text-slate-600 dark:text-slate-300">State Filter:</span>
            <span className="font-semibold text-orange-700 dark:text-orange-400">{selectedState}</span>
            <button
              type="button"
              onClick={() => onSelectState('ALL')}
              className="ml-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              Clear
            </button>
          </div>
        )}

        {/* Interactive Hover Tooltip */}
        {hoverInfo && (
          <div
            className="pointer-events-none absolute z-20 min-w-[220px] rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-xl dark:border-slate-700 dark:bg-slate-900"
            style={{
              left: Math.min(hoverInfo.x + 14, (mapContainerRef.current?.clientWidth ?? 600) - 240),
              top: Math.max(12, hoverInfo.y - 18),
            }}
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-2 dark:border-slate-800">
              <div>
                <div className="font-display text-sm font-bold text-slate-900 dark:text-slate-50">
                  {hoverInfo.stateName}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Code: {hoverInfo.abbr} · Rank #{hoverInfo.data.rank} of 50
                </div>
              </div>
              <span className="font-mono text-xs font-bold text-orange-600 dark:text-orange-400">
                {hoverInfo.abbr}
              </span>
            </div>

            <div className="mt-2 space-y-1">
              <div className="flex items-center justify-between gap-4">
                <span className="font-medium text-slate-600 dark:text-slate-300">
                  {metricDef.shortLabel}:
                </span>
                <span className="font-mono font-bold text-orange-600 tabular-nums dark:text-orange-400">
                  {formatMetricValue(getMetricValue(hoverInfo.data, metric), metric)}
                </span>
              </div>
              {metric !== 'revenue' && (
                <div className="flex items-center justify-between gap-4 text-[11px]">
                  <span className="text-slate-400 dark:text-slate-500">Revenue:</span>
                  <span className="font-mono text-slate-700 tabular-nums dark:text-slate-300">
                    {formatMetricValue(hoverInfo.data.revenue, 'revenue', true)}
                  </span>
                </div>
              )}
              {metric !== 'profit' && (
                <div className="flex items-center justify-between gap-4 text-[11px]">
                  <span className="text-slate-400 dark:text-slate-500">Profit:</span>
                  <span className="font-mono text-slate-700 tabular-nums dark:text-slate-300">
                    {formatMetricValue(hoverInfo.data.profit, 'profit', true)}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between gap-4 text-[11px]">
                <span className="text-slate-400 dark:text-slate-500">Units Sold:</span>
                <span className="font-mono text-slate-700 tabular-nums dark:text-slate-300">
                  {formatMetricValue(hoverInfo.data.unitsSold, 'unitsSold')}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Animated Monthly Timeline (January – December 2025) */}
      <div className="border-t border-slate-200 bg-slate-50/70 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900/80">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          {/* Playback Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onTogglePlay}
              className="inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-orange-700"
            >
              {isPlaying ? (
                <>
                  <Pause className="h-3.5 w-3.5" />
                  Pause
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  Play 2025
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onResetTimeline}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-700"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>

            <div className="ml-1 text-xs text-slate-500 dark:text-slate-400">
              {activeMonth === null ? (
                <span>Full filtered date range</span>
              ) : (
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  Timeline: <span className="text-orange-600 dark:text-orange-400">{MONTHS_FULL[activeMonth]} 2025</span>
                </span>
              )}
            </div>
          </div>

          {/* 12-Month Scrubber & Month Ticks */}
          <div className="flex flex-1 flex-col gap-1.5 lg:max-w-2xl">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => onChangeActiveMonth(null)}
                className={`shrink-0 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                  activeMonth === null
                    ? 'bg-slate-900 text-white dark:bg-orange-600'
                    : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                }`}
              >
                All Months
              </button>
              <input
                type="range"
                aria-label="2025 Monthly Timeline"
                min={0}
                max={11}
                step={1}
                value={activeMonth ?? 0}
                onChange={(e) => onChangeActiveMonth(Number(e.target.value))}
                className="timeline-slider w-full"
                style={{
                  background:
                    activeMonth !== null
                      ? `linear-gradient(to right, #ea580c ${(activeMonth / 11) * 100}%, ${isDark ? '#334155' : '#e2e8f0'} ${(activeMonth / 11) * 100}%)`
                      : isDark
                        ? '#334155'
                        : '#e2e8f0',
                  borderRadius: '9999px',
                  height: '6px',
                }}
              />
            </div>

            <div className="grid grid-cols-12 gap-0.5 pl-[68px]">
              {MONTHS_SHORT.map((mShort, idx) => {
                const isSelectedMonth = activeMonth === idx;
                return (
                  <button
                    key={mShort}
                    type="button"
                    onClick={() => onChangeActiveMonth(idx)}
                    className={`rounded py-0.5 text-center text-[11px] font-medium transition-colors ${
                      isSelectedMonth
                        ? 'bg-orange-100 font-semibold text-orange-700 dark:bg-orange-950/60 dark:text-orange-400'
                        : 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                    }`}
                  >
                    {mShort}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
