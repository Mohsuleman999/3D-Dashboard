import { Box, Grid3x3, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { DailyAggregation, MetricKey } from '../types/sales';
import {
  formatMetricValue,
  getMetricValue,
  METRIC_DEFINITIONS,
  MONTHS_SHORT,
} from '../utils/salesData';

interface CalendarSkylineProps {
  dailyData: DailyAggregation[];
  metric: MetricKey;
  selectedState: string;
  isDark: boolean;
}

interface HoveredDayState {
  x: number;
  y: number;
  day: DailyAggregation;
}

const COLOR_STOPS: Array<[number, number, number]> = [
  [255, 245, 235],
  [254, 215, 170],
  [251, 146, 60],
  [234, 88, 12],
  [154, 52, 18],
];

function sampleOrangeColor(t: number, target: THREE.Color): void {
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (COLOR_STOPS.length - 1);
  const idx = Math.min(COLOR_STOPS.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const c0 = COLOR_STOPS[idx];
  const c1 = COLOR_STOPS[idx + 1];
  target.setRGB(
    (c0[0] + (c1[0] - c0[0]) * frac) / 255,
    (c0[1] + (c1[1] - c0[1]) * frac) / 255,
    (c0[2] + (c1[2] - c0[2]) * frac) / 255,
  );
}

function detectSoftwareWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = dbg
      ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
      : '';
    const isSw = /SwiftShader|llvmpipe|Software|Mesa/i.test(rendererStr);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return isSw;
  } catch {
    return true;
  }
}

const GRID_W = 53;
const GRID_D = 7;
const CELL_STEP_X = 0.88;
const CELL_STEP_Z = 1.05;
const CAM_2D_POS = new THREE.Vector3(0, 34, 0.02);
const CAM_2D_TARGET = new THREE.Vector3(0, 0, 0);
const CAM_3D_POS = new THREE.Vector3(11.5, 20.5, 27.5);
const CAM_3D_TARGET = new THREE.Vector3(0, 1.8, 0);

// Pre-allocated scratch objects outside frame loop
const _dummy = new THREE.Object3D();
const _tmpColor = new THREE.Color();
const _hoverHighlightLight = new THREE.Color('#0f172a');
const _hoverHighlightDark = new THREE.Color('#ffffff');
const _inactiveTintLight = new THREE.Color('#e2e8f0');
const _inactiveTintDark = new THREE.Color('#1e293b');

export function CalendarSkyline({
  dailyData,
  metric,
  selectedState,
  isDark,
}: CalendarSkylineProps) {
  const [is3D, setIs3D] = useState<boolean>(false);
  const [webglFailed, setWebglFailed] = useState<boolean>(false);
  const [hoveredDay, setHoveredDay] = useState<HoveredDayState | null>(null);

  const mountRef = useRef<HTMLDivElement | null>(null);
  const is3DRef = useRef<boolean>(is3D);
  const isDarkRef = useRef<boolean>(isDark);
  const dailyDataRef = useRef<DailyAggregation[]>(dailyData);
  const metricRef = useRef<MetricKey>(metric);

  is3DRef.current = is3D;
  isDarkRef.current = isDark;
  dailyDataRef.current = dailyData;
  metricRef.current = metric;

  const stats = useMemo(() => {
    let maxVal = 1;
    let peakDay: DailyAggregation | null = null;
    let activeSum = 0;
    let activeCount = 0;

    for (const d of dailyData) {
      const val = getMetricValue(d, metric);
      if (val > maxVal) maxVal = val;
      if (d.inActiveRange) {
        activeSum += val;
        activeCount += 1;
        if (!peakDay || val > getMetricValue(peakDay, metric)) {
          peakDay = d;
        }
      }
    }

    return {
      maxVal,
      peakDay,
      dailyAvg: activeCount > 0 ? activeSum / activeCount : 0,
      activeCount,
    };
  }, [dailyData, metric]);

  const maxValRef = useRef<number>(stats.maxVal);
  maxValRef.current = stats.maxVal;

  // Imperative handles to trigger camera reset, theme updates & on-demand render wakes
  const sceneControlsRef = useRef<{
    requestRender: () => void;
    triggerCameraTransition: (to3D: boolean) => void;
    resetCamera: () => void;
    applyTheme: (dark: boolean) => void;
  } | null>(null);

  // Initialize Three.js Scene once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    let renderer: THREE.WebGLRenderer;

    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: isSoftwareGl ? 'low-power' : 'high-performance',
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const glCtx = renderer.getContext();
    if (!glCtx) {
      setWebglFailed(true);
      renderer.dispose();
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isSoftwareGl ? 1.5 : 2));
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 340);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(isDarkRef.current ? '#0b1120' : '#fafafa');

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(
      36,
      (container.clientWidth || 800) / (container.clientHeight || 340),
      0.1,
      200,
    );
    camera.position.copy(is3DRef.current ? CAM_3D_POS : CAM_2D_POS);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.copy(is3DRef.current ? CAM_3D_TARGET : CAM_2D_TARGET);
    controls.minDistance = 12;
    controls.maxDistance = 68;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.enableRotate = is3DRef.current;
    controls.update();

    // Lighting
    const hemi = new THREE.HemisphereLight(
      '#ffffff',
      isDarkRef.current ? '#1e293b' : '#e2e8f0',
      0.85,
    );
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#fff8f1', 1.35);
    keyLight.position.set(16, 28, 18);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(
      isDarkRef.current ? '#334155' : '#e2e8f0',
      0.55,
    );
    rimLight.position.set(-18, 14, -16);
    scene.add(rimLight);

    // Subtle architectural plinth & grid hairlines
    const plinthW = GRID_W * CELL_STEP_X + 1.4;
    const plinthD = GRID_D * CELL_STEP_Z + 1.2;
    const plinthGeo = new THREE.BoxGeometry(plinthW, 0.14, plinthD);
    const plinthMat = new THREE.MeshStandardMaterial({
      color: isDarkRef.current ? '#111827' : '#ffffff',
      roughness: 0.85,
      metalness: 0.02,
    });
    const plinthMesh = new THREE.Mesh(plinthGeo, plinthMat);
    plinthMesh.position.set(0, -0.075, 0);
    scene.add(plinthMesh);

    const plinthEdgeGeo = new THREE.EdgesGeometry(plinthGeo);
    const plinthEdgeMat = new THREE.LineBasicMaterial({
      color: isDarkRef.current ? '#1e293b' : '#e2e8f0',
    });
    const plinthEdges = new THREE.LineSegments(plinthEdgeGeo, plinthEdgeMat);
    plinthEdges.position.copy(plinthMesh.position);
    scene.add(plinthEdges);

    // Instanced columns (unit height anchored at base y = 0)
    const count = 365;
    const boxGeo = new THREE.BoxGeometry(0.72, 1, 0.86);
    boxGeo.translate(0, 0.5, 0);

    const boxMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.42,
      metalness: 0.06,
    });

    const instancedMesh = new THREE.InstancedMesh(boxGeo, boxMat, count);
    instancedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const currentHeights = new Float32Array(count);
    const currentColors = new Array<THREE.Color>(count);
    for (let i = 0; i < count; i++) {
      currentHeights[i] = 0.06;
      currentColors[i] = new THREE.Color('#fed7aa');
      instancedMesh.setColorAt(i, currentColors[i]);
    }
    if (instancedMesh.instanceColor) {
      instancedMesh.instanceColor.needsUpdate = true;
    }
    scene.add(instancedMesh);

    // Animation state
    let modeMix = is3DRef.current ? 1 : 0;
    let cameraAnimating = false;
    let hoveredInstanceId: number | null = null;
    let rafId: number | null = null;
    let pendingFence = false;
    let lastTime = performance.now();
    let destroyed = false;

    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();

    const applyInstanceTransforms = (dt: number): boolean => {
      const days = dailyDataRef.current;
      const activeMetric = metricRef.current;
      const maxVal = Math.max(1, maxValRef.current);
      const targetModeMix = is3DRef.current ? 1 : 0;

      const prevMix = modeMix;
      modeMix = THREE.MathUtils.damp(modeMix, targetModeMix, 6.5, dt);
      let stillMoving = Math.abs(modeMix - prevMix) > 0.0005 || Math.abs(modeMix - targetModeMix) > 0.0005;

      if (cameraAnimating) {
        const camTargetPos = is3DRef.current ? CAM_3D_POS : CAM_2D_POS;
        const ctrlTargetPos = is3DRef.current ? CAM_3D_TARGET : CAM_2D_TARGET;
        camera.position.x = THREE.MathUtils.damp(camera.position.x, camTargetPos.x, 5.8, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, camTargetPos.y, 5.8, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, camTargetPos.z, 5.8, dt);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, ctrlTargetPos.x, 5.8, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, ctrlTargetPos.y, 5.8, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, ctrlTargetPos.z, 5.8, dt);

        if (
          camera.position.distanceTo(camTargetPos) < 0.05 &&
          controls.target.distanceTo(ctrlTargetPos) < 0.05
        ) {
          camera.position.copy(camTargetPos);
          controls.target.copy(ctrlTargetPos);
          cameraAnimating = false;
          controls.enableRotate = is3DRef.current;
        } else {
          stillMoving = true;
        }
      }

      let colorChanged = false;
      for (let i = 0; i < days.length && i < count; i++) {
        const d = days[i];
        const val = getMetricValue(d, activeMetric);
        const norm = Math.min(1, Math.max(0, val / maxVal));

        // In 2D mode: uniform thin flat tiles (0.06); in 3D mode: extruded skyline columns up to 9.2 units
        const skylineHeight = 0.14 + Math.pow(norm, 0.92) * 9.2;
        const targetH = THREE.MathUtils.lerp(0.06, skylineHeight, modeMix);
        const nextH = THREE.MathUtils.damp(currentHeights[i], targetH, 8.0, dt);

        if (Math.abs(nextH - targetH) > 0.002) {
          stillMoving = true;
        }
        currentHeights[i] = nextH;

        const x = (d.weekIndex - (GRID_W - 1) / 2) * CELL_STEP_X;
        const z = (d.dayOfWeek - (GRID_D - 1) / 2) * CELL_STEP_Z;

        _dummy.position.set(x, 0, z);
        _dummy.scale.set(1, nextH, 1);
        _dummy.updateMatrix();
        instancedMesh.setMatrixAt(i, _dummy.matrix);

        if (i === hoveredInstanceId) {
          _tmpColor.copy(
            isDarkRef.current ? _hoverHighlightDark : _hoverHighlightLight,
          );
        } else if (!d.inActiveRange) {
          sampleOrangeColor(norm * 0.25, _tmpColor);
          _tmpColor.lerp(
            isDarkRef.current ? _inactiveTintDark : _inactiveTintLight,
            0.72,
          );
        } else {
          sampleOrangeColor(norm, _tmpColor);
        }

        if (
          Math.abs(currentColors[i].r - _tmpColor.r) > 0.002 ||
          Math.abs(currentColors[i].g - _tmpColor.g) > 0.002 ||
          Math.abs(currentColors[i].b - _tmpColor.b) > 0.002
        ) {
          currentColors[i].lerp(_tmpColor, Math.min(1, dt * 12));
          instancedMesh.setColorAt(i, currentColors[i]);
          colorChanged = true;
          stillMoving = true;
        }
      }

      instancedMesh.instanceMatrix.needsUpdate = true;
      if (colorChanged && instancedMesh.instanceColor) {
        instancedMesh.instanceColor.needsUpdate = true;
      }

      return stillMoving;
    };

    const renderLoop = (now: number) => {
      rafId = null;
      if (destroyed) return;

      // FenceSync pacing on software WebGL
      if (isSoftwareGl && pendingFence) {
        const gl2 = glCtx as WebGL2RenderingContext;
        if (typeof gl2.fenceSync === 'function') {
          const sync = gl2.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0);
          if (sync) {
            gl2.flush();
            const status = gl2.clientWaitSync(sync, 0, 0);
            gl2.deleteSync(sync);
            if (status === gl2.TIMEOUT_EXPIRED) {
              rafId = requestAnimationFrame(renderLoop);
              return;
            }
          }
        }
        pendingFence = false;
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const controlsChanged = controls.update();
      const sceneMoving = applyInstanceTransforms(dt);
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        pendingFence = true;
      }

      if (sceneMoving || controlsChanged) {
        rafId = requestAnimationFrame(renderLoop);
      }
    };

    const requestRender = () => {
      if (destroyed || rafId !== null) return;
      lastTime = performance.now();
      rafId = requestAnimationFrame(renderLoop);
    };

    sceneControlsRef.current = {
      requestRender,
      triggerCameraTransition: (to3D: boolean) => {
        controls.enableRotate = to3D;
        cameraAnimating = true;
        requestRender();
      },
      resetCamera: () => {
        cameraAnimating = true;
        requestRender();
      },
      applyTheme: (dark: boolean) => {
        scene.background = new THREE.Color(dark ? '#0b1120' : '#fafafa');
        hemi.groundColor.set(dark ? '#1e293b' : '#e2e8f0');
        rimLight.color.set(dark ? '#334155' : '#e2e8f0');
        plinthMat.color.set(dark ? '#111827' : '#ffffff');
        plinthEdgeMat.color.set(dark ? '#1e293b' : '#e2e8f0');
        requestRender();
      },
    };

    const handleControlsChange = () => requestRender();
    controls.addEventListener('change', handleControlsChange);

    // Raycasting for daily column hover tooltip
    const handlePointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObject(instancedMesh, false);

      if (hits.length > 0 && hits[0].instanceId !== undefined) {
        const idx = hits[0].instanceId;
        const day = dailyDataRef.current[idx];
        if (day) {
          if (hoveredInstanceId !== idx) {
            hoveredInstanceId = idx;
            requestRender();
          }
          renderer.domElement.style.cursor = 'pointer';
          setHoveredDay({
            x: e.clientX - rect.left,
            y: e.clientY - rect.top,
            day,
          });
          return;
        }
      }

      if (hoveredInstanceId !== null) {
        hoveredInstanceId = null;
        requestRender();
      }
      renderer.domElement.style.cursor = is3DRef.current ? 'grab' : 'default';
      setHoveredDay(null);
    };

    const handlePointerLeave = () => {
      if (hoveredInstanceId !== null) {
        hoveredInstanceId = null;
        requestRender();
      }
      setHoveredDay(null);
    };

    renderer.domElement.addEventListener('pointermove', handlePointerMove);
    renderer.domElement.addEventListener('pointerleave', handlePointerLeave);

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(100, entry.contentRect.width);
        const h = Math.max(100, entry.contentRect.height);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        requestRender();
      }
    });
    resizeObserver.observe(container);

    // Initial render
    applyInstanceTransforms(0.016);
    requestRender();

    return () => {
      destroyed = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      controls.removeEventListener('change', handleControlsChange);
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      renderer.domElement.removeEventListener('pointerleave', handlePointerLeave);
      controls.dispose();
      boxGeo.dispose();
      boxMat.dispose();
      plinthGeo.dispose();
      plinthMat.dispose();
      plinthEdgeGeo.dispose();
      plinthEdgeMat.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneControlsRef.current = null;
    };
  }, []);

  // Wake renderer & trigger smooth height/color damping when data or metric changes
  useEffect(() => {
    sceneControlsRef.current?.requestRender();
  }, [dailyData, metric]);

  // Sync Three.js scene colors with Light / Dark mode toggle
  useEffect(() => {
    sceneControlsRef.current?.applyTheme(isDark);
  }, [isDark]);

  const handleToggleMode = useCallback((next3D: boolean) => {
    setIs3D(next3D);
    is3DRef.current = next3D;
    sceneControlsRef.current?.triggerCameraTransition(next3D);
  }, []);

  const metricDef = METRIC_DEFINITIONS[metric];

  const formatReadableDate = (isoDate: string) => {
    const [y, m, d] = isoDate.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    });
  };

  return (
    <section
      aria-label="2025 Daily Contribution Calendar Skyline"
      className="overflow-hidden rounded-xl border border-slate-200 bg-white transition-colors dark:border-slate-800 dark:bg-slate-900"
    >
      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-50">
              2025 Daily Contribution Skyline
            </h2>
            <span className="font-mono text-xs font-medium text-orange-600 dark:text-orange-400">
              365 Days · {metricDef.shortLabel}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {selectedState === 'ALL' ? 'All 50 US states' : selectedState} ·{' '}
            {is3D
              ? '3D skyline columns (drag to orbit, scroll to zoom)'
              : '2D daily contribution heatmap across 53 weeks'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Compact Color Legend */}
          <div className="hidden items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 sm:flex">
            <span>Low</span>
            <span className="h-2.5 w-2.5 rounded-xs bg-[#fff5eb] ring-1 ring-slate-200 dark:ring-slate-700" />
            <span className="h-2.5 w-2.5 rounded-xs bg-[#fed7aa]" />
            <span className="h-2.5 w-2.5 rounded-xs bg-[#fb923c]" />
            <span className="h-2.5 w-2.5 rounded-xs bg-[#ea580c]" />
            <span className="h-2.5 w-2.5 rounded-xs bg-[#9a3412]" />
            <span>Peak</span>
          </div>

          {is3D && !webglFailed && (
            <button
              type="button"
              onClick={() => sceneControlsRef.current?.resetCamera()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Angle
            </button>
          )}

          {/* Separate Calendar 2D / 3D Toggle */}
          <div
            role="group"
            aria-label="Calendar visualization mode"
            className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <button
              type="button"
              onClick={() => handleToggleMode(false)}
              aria-pressed={!is3D}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-colors ${
                !is3D
                  ? 'bg-orange-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <Grid3x3 className="h-3.5 w-3.5" />
              2D Heatmap
            </button>
            <button
              type="button"
              onClick={() => handleToggleMode(true)}
              aria-pressed={is3D}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-colors ${
                is3D
                  ? 'bg-orange-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <Box className="h-3.5 w-3.5" />
              3D Skyline
            </button>
          </div>
        </div>
      </div>

      {/* Three.js Canvas or Safe 2D SVG Fallback */}
      <div className="relative bg-[#fafafa] transition-colors dark:bg-[#0b1120]">
        {!webglFailed ? (
          <>
            <div
              ref={mountRef}
              className="h-[270px] w-full sm:h-[310px]"
            />

            {/* Month axis bar under 2D heatmap */}
            {!is3D && (
              <div className="pointer-events-none mx-auto grid max-w-5xl grid-cols-12 px-6 pb-2 text-center text-[11px] font-medium text-slate-400 dark:text-slate-500">
                {MONTHS_SHORT.map((m) => (
                  <span key={m}>{m}</span>
                ))}
              </div>
            )}

            {/* Sibling Tooltip (no backdrop-filter over WebGL canvas) */}
            {hoveredDay && (
              <div
                className="pointer-events-none absolute z-20 min-w-[205px] rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-lg dark:border-slate-700 dark:bg-slate-900"
                style={{
                  left: Math.min(
                    hoveredDay.x + 14,
                    (mountRef.current?.clientWidth ?? 600) - 225,
                  ),
                  top: Math.max(10, hoveredDay.y - 24),
                }}
              >
                <div className="font-semibold text-slate-900 dark:text-slate-50">
                  {formatReadableDate(hoveredDay.day.date)}
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-4 border-t border-slate-100 pt-1.5 dark:border-slate-800">
                  <span className="text-slate-500 dark:text-slate-400">{metricDef.shortLabel}:</span>
                  <span className="font-mono font-bold text-orange-600 tabular-nums dark:text-orange-400">
                    {formatMetricValue(
                      getMetricValue(hoveredDay.day, metric),
                      metric,
                    )}
                  </span>
                </div>
                {metric !== 'revenue' && (
                  <div className="mt-0.5 flex items-center justify-between gap-4 text-[11px]">
                    <span className="text-slate-400 dark:text-slate-500">Revenue:</span>
                    <span className="font-mono text-slate-700 tabular-nums dark:text-slate-300">
                      {formatMetricValue(hoveredDay.day.revenue, 'revenue', true)}
                    </span>
                  </div>
                )}
                <div className="mt-0.5 flex items-center justify-between gap-4 text-[11px]">
                  <span className="text-slate-400 dark:text-slate-500">Transactions:</span>
                  <span className="font-mono text-slate-700 tabular-nums dark:text-slate-300">
                    {formatMetricValue(hoveredDay.day.transactions, 'transactions')}
                  </span>
                </div>
              </div>
            )}
          </>
        ) : (
          /* Fallback 2D SVG Contribution Grid if WebGL is unavailable */
          <div className="overflow-x-auto p-5">
            <svg viewBox="0 0 760 116" className="mx-auto w-full max-w-5xl">
              {dailyData.map((d) => {
                const val = getMetricValue(d, metric);
                const t = Math.min(1, val / Math.max(1, stats.maxVal));
                const idx = Math.min(
                  COLOR_STOPS.length - 1,
                  Math.floor(t * (COLOR_STOPS.length - 1)),
                );
                const [r, g, b] = COLOR_STOPS[idx];
                const fill = d.inActiveRange
                  ? `rgb(${r},${g},${b})`
                  : isDark
                    ? '#1e293b'
                    : '#e2e8f0';
                return (
                  <rect
                    key={d.date}
                    x={d.weekIndex * 14 + 10}
                    y={d.dayOfWeek * 14 + 8}
                    width={11}
                    height={11}
                    rx={2}
                    fill={fill}
                  >
                    <title>{`${d.date}: ${formatMetricValue(val, metric)}`}</title>
                  </rect>
                );
              })}
            </svg>
          </div>
        )}
      </div>

      {/* Summary Footer Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 bg-white px-5 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
        <div className="flex flex-wrap items-center gap-5">
          <div>
            <span className="text-slate-400 dark:text-slate-500">Active Days: </span>
            <span className="font-mono font-semibold text-slate-800 tabular-nums dark:text-slate-100">
              {stats.activeCount} / 365
            </span>
          </div>
          <div>
            <span className="text-slate-400 dark:text-slate-500">Daily Average: </span>
            <span className="font-mono font-semibold text-slate-800 tabular-nums dark:text-slate-100">
              {formatMetricValue(stats.dailyAvg, metric, true)}
            </span>
          </div>
          {stats.peakDay && (
            <div>
              <span className="text-slate-400 dark:text-slate-500">Peak Day: </span>
              <span className="font-mono font-semibold text-orange-600 tabular-nums dark:text-orange-400">
                {stats.peakDay.date} (
                {formatMetricValue(getMetricValue(stats.peakDay, metric), metric, true)})
              </span>
            </div>
          )}
        </div>
        <div className="text-[11px] text-slate-400 dark:text-slate-500">
          {is3D
            ? 'Column height & color scaled to daily performance'
            : 'Click 3D Skyline to extrude daily columns'}
        </div>
      </div>
    </section>
  );
}
