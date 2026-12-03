import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { AnimationEvent } from "react";
import "./living-web.css";

// ---------------------------------------------------------------------------
// LivingWeb
//
// A large, quiet orb web in the top-right corner, behind the UI. Moving a
// fine pointer near one of its middle spokes plucks that strand: it gives a
// small damped wobble, a dew glint flashes where the pointer came closest,
// and the one resident spider scuttles a few px and settles.
//
// A persistent backdrop, not part of the Halloween scheduler. Decorative
// only: aria-hidden, nothing focusable, no pointer events. The spider has one
// very slow CSS idle drift; it is disabled for reduced motion and coarse
// pointers, where the web is static and nothing listens. No timers: pointer
// work happens only when the pointer moves.
// ---------------------------------------------------------------------------

type Point = readonly [number, number];

// --- Geometry ----------------------------------------------------------------

const WEB_VIEW = 760;
/** The hub: the SVG's top-right corner, just off the window's edge. */
const WEB_HUB: Point = [WEB_VIEW, 0];
const WEB_SPOKE_ANGLES = [90, 105, 120, 135, 150, 165, 180] as const;
/** The spokes run past the outer ring, so they do not stop on it. */
const WEB_SPOKE_RADIUS = 748;
/** One extra outer ring, with a little spoke left beyond it. */
const WEB_ARC_RADII = [120, 220, 320, 420, 520, 620, 700] as const;
/** Each arc sags toward the hub: its control point sits at this share of the radius. */
const WEB_ARC_SAG = 0.94;
/** The one missing arc segment, for realism. */
const WEB_GAP = { radius: 520, from: 150, to: 165 } as const;
/** Only the middle spokes can be plucked; the outermost two stay still. */
const WEB_ACTIVE_SPOKES = [1, 2, 3, 4, 5] as const;
/** The resident spider's place on the web: in the open margin beside the panels. */
const WEB_SPIDER_ANGLE = 105;
const WEB_SPIDER_RADIUS = 200;

// --- Interaction -------------------------------------------------------------

/** How near the pointer must come to a strand to pluck it, in screen px. */
const WEB_PLUCK_RADIUS_PX = 90;
const WEB_PLUCK_COOLDOWN_MS = 350;
/** Largest parallax shift, in px, opposite the pointer. */
const WEB_PARALLAX_PX = 2.5;

function webPoint(angle: number, radius: number): Point {
  const a = (angle * Math.PI) / 180;
  return [WEB_HUB[0] + Math.cos(a) * radius, WEB_HUB[1] + Math.sin(a) * radius];
}

function fixed(value: number): number {
  return Math.round(value * 100) / 100;
}

function clampValue(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function moveTo(point: Point): string {
  return `M${fixed(point[0])} ${fixed(point[1])}`;
}

const WEB_TIPS: readonly Point[] = WEB_SPOKE_ANGLES.map((angle) =>
  webPoint(angle, WEB_SPOKE_RADIUS),
);

/** One straight path per spoke, hub to tip, so each can wobble on its own. */
const WEB_SPOKE_PATHS: readonly string[] = WEB_TIPS.map(
  (tip) => `${moveTo(WEB_HUB)}L${fixed(tip[0])} ${fixed(tip[1])}`,
);

/** Every arc segment, spoke to spoke, as one static path. */
const WEB_ARCS_PATH: string = WEB_ARC_RADII.flatMap((radius) =>
  WEB_SPOKE_ANGLES.slice(0, -1).map((from, index) => {
    const to = WEB_SPOKE_ANGLES[index + 1] ?? from;
    if (radius === WEB_GAP.radius && from === WEB_GAP.from && to === WEB_GAP.to) return "";
    const start = webPoint(from, radius);
    const control = webPoint((from + to) / 2, radius * WEB_ARC_SAG);
    const end = webPoint(to, radius);
    return `${moveTo(start)}Q${fixed(control[0])} ${fixed(control[1])} ${fixed(end[0])} ${fixed(end[1])}`;
  }),
).join("");

/** The nearest point to `point` on the spoke from the hub to `tip`. */
function nearestOnSpoke(point: Point, tip: Point): { at: Point; distance: number } {
  const dx = tip[0] - WEB_HUB[0];
  const dy = tip[1] - WEB_HUB[1];
  const along = ((point[0] - WEB_HUB[0]) * dx + (point[1] - WEB_HUB[1]) * dy) / (dx * dx + dy * dy);
  const t = clampValue(along, 0, 1);
  const at: Point = [WEB_HUB[0] + dx * t, WEB_HUB[1] + dy * t];
  return { at, distance: Math.hypot(point[0] - at[0], point[1] - at[1]) };
}

// --- Spider ------------------------------------------------------------------
// Drawn head up at the origin, then turned so its head points up its spoke
// toward the hub. Legs are drawn for the left side and mirrored.

const WEB_SPIDER_AT = webPoint(WEB_SPIDER_ANGLE, WEB_SPIDER_RADIUS);
const WEB_SPIDER_TRANSFORM = `translate(${fixed(WEB_SPIDER_AT[0])} ${fixed(WEB_SPIDER_AT[1])}) rotate(${WEB_SPIDER_ANGLE - 90})`;
/** Its scuttle turns about where it sits. */
const WEB_SPIDER_ORIGIN = `${fixed(WEB_SPIDER_AT[0])}px ${fixed(WEB_SPIDER_AT[1])}px`;

/** Four jointed legs, reaching about 8 units past the body. */
const WEB_SPIDER_LEGS_PATH =
  "M-2.4 -4.6L-6.4 -8.6L-8.6 -12.6" +
  "M-3 -3.4L-8 -5.4L-11 -8.2" +
  "M-3 -2.2L-8.2 -0.6L-11.2 2.4" +
  "M-2.4 -1.2L-6.4 2.6L-8 7.6";

// --- Reduced motion and pointer ---------------------------------------------
// The same matchMedia + useSyncExternalStore pattern as HalloweenLayer.

function mediaStore(query: string, serverValue: boolean) {
  let list: MediaQueryList | null | undefined;
  const getList = (): MediaQueryList | null => {
    if (list === undefined) {
      list =
        typeof window !== "undefined" && typeof window.matchMedia === "function"
          ? window.matchMedia(query)
          : null;
    }
    return list;
  };
  return {
    subscribe(onChange: () => void): () => void {
      const media = getList();
      if (media === null) return () => undefined;
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    getSnapshot(): boolean {
      return getList()?.matches ?? false;
    },
    /** There is no preference or pointer to read on the server: stay static. */
    getServerSnapshot(): boolean {
      return serverValue;
    },
  };
}

const REDUCED_MOTION = mediaStore("(prefers-reduced-motion: reduce)", true);
const FINE_POINTER = mediaStore("(pointer: fine)", false);

// --- Component ---------------------------------------------------------------

interface WebPluck {
  /** Index into WEB_SPOKE_ANGLES. */
  spoke: number;
  /** Where the dew glint shows: the nearest point on that spoke. */
  dew: Point;
}

export function LivingWeb() {
  const reducedMotion = useSyncExternalStore(
    REDUCED_MOTION.subscribe,
    REDUCED_MOTION.getSnapshot,
    REDUCED_MOTION.getServerSnapshot,
  );
  const finePointer = useSyncExternalStore(
    FINE_POINTER.subscribe,
    FINE_POINTER.getSnapshot,
    FINE_POINTER.getServerSnapshot,
  );
  const interactive = !reducedMotion && finePointer;
  const webRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  // Keys the plucked spoke, the dew, and the spider, so each pluck restarts them.
  const [pluckTick, setPluckTick] = useState(0);
  const [pluck, setPluck] = useState<WebPluck | null>(null);

  useEffect(() => {
    if (!interactive || typeof window === "undefined") return undefined;
    const web = webRef.current;
    const svg = svgRef.current;
    if (web === null || svg === null) return undefined;

    let frame: number | undefined;
    let pointerX = 0;
    let pointerY = 0;
    /** The spoke last plucked, while the pointer stays near it. */
    let held: number | null = null;
    let lastPluckAt = Number.NEGATIVE_INFINITY;

    const setShift = (x: number, y: number): void => {
      web.style.setProperty("--da-living-web-shift-x", `${fixed(x)}px`);
      web.style.setProperty("--da-living-web-shift-y", `${fixed(y)}px`);
    };

    const update = (): void => {
      frame = undefined;
      // Parallax: up to 2.5px opposite the pointer, with no easing while moving.
      web.classList.remove("da-living-web__web--resting");
      setShift(
        clampValue((0.5 - pointerX / window.innerWidth) * WEB_PARALLAX_PX * 2, -WEB_PARALLAX_PX, WEB_PARALLAX_PX),
        clampValue((0.5 - pointerY / window.innerHeight) * WEB_PARALLAX_PX * 2, -WEB_PARALLAX_PX, WEB_PARALLAX_PX),
      );

      // Map the pointer into viewBox units, and find the nearest middle spoke.
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0) return;
      const scale = WEB_VIEW / rect.width;
      const point: Point = [(pointerX - rect.left) * scale, (pointerY - rect.top) * scale];
      const reach = WEB_PLUCK_RADIUS_PX * scale;
      let nearest: { spoke: number; at: Point; distance: number } | null = null;
      for (const spoke of WEB_ACTIVE_SPOKES) {
        const tip = WEB_TIPS[spoke];
        if (tip === undefined) continue;
        const hit = nearestOnSpoke(point, tip);
        if (hit.distance <= reach && (nearest === null || hit.distance < nearest.distance)) {
          nearest = { spoke, at: hit.at, distance: hit.distance };
        }
      }
      if (nearest === null) {
        // Out of reach of every strand: re-armed.
        held = null;
        return;
      }
      // Still near the strand it just plucked: it does not pluck again.
      if (nearest.spoke === held) return;
      const now = window.performance.now();
      if (now - lastPluckAt < WEB_PLUCK_COOLDOWN_MS) return;
      held = nearest.spoke;
      lastPluckAt = now;
      const plucked: WebPluck = { spoke: nearest.spoke, dew: nearest.at };
      setPluckTick((tick) => tick + 1);
      setPluck(plucked);
    };

    const onPointerMove = (event: PointerEvent): void => {
      pointerX = event.clientX;
      pointerY = event.clientY;
      if (frame === undefined) frame = window.requestAnimationFrame(update);
    };

    // Leaving the document eases the web back to centre and re-arms it.
    const onPointerOut = (event: PointerEvent): void => {
      if (event.relatedTarget !== null) return;
      if (frame !== undefined) {
        window.cancelAnimationFrame(frame);
        frame = undefined;
      }
      held = null;
      web.classList.add("da-living-web__web--resting");
      setShift(0, 0);
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerout", onPointerOut, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerout", onPointerOut);
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      web.classList.remove("da-living-web__web--resting");
      web.style.removeProperty("--da-living-web-shift-x");
      web.style.removeProperty("--da-living-web-shift-y");
      setPluck(null);
    };
  }, [interactive]);

  /** The wobble has ended: clear the spoke, if it is still the active one. */
  const onSpokeEnd = (spoke: number) => (event: AnimationEvent<SVGGElement>): void => {
    if (event.target !== event.currentTarget || event.animationName !== "da-living-web-pluck") return;
    setPluck((current) => (current !== null && current.spoke === spoke ? null : current));
  };

  return (
    <div className="da-living-web" aria-hidden="true">
      <div ref={webRef} className="da-living-web__web">
        <svg ref={svgRef} className="da-living-web__svg" viewBox="0 0 760 760" focusable="false">
          <path className="da-living-web__strand" d={WEB_ARCS_PATH} />
          {WEB_SPOKE_PATHS.map((d, index) => {
            const plucked = pluck !== null && pluck.spoke === index;
            return (
              <g
                key={plucked ? `spoke-${index}-${pluckTick}` : `spoke-${index}`}
                className={plucked ? "da-living-web__spoke is-plucked" : "da-living-web__spoke"}
                onAnimationEnd={plucked ? onSpokeEnd(index) : undefined}
              >
                <path className="da-living-web__strand" d={d} />
              </g>
            );
          })}
          {pluck !== null && (
            <circle
              key={`dew-${pluckTick}`}
              className="da-living-web__dew"
              cx={fixed(pluck.dew[0])}
              cy={fixed(pluck.dew[1])}
              r="2.4"
            />
          )}
          <g
            key={`spider-${pluckTick}`}
            className={pluck !== null ? "da-living-web__spider is-startled" : "da-living-web__spider"}
            style={{ transformOrigin: WEB_SPIDER_ORIGIN }}
          >
            <g transform={WEB_SPIDER_TRANSFORM}>
              <g className="da-living-web__spider-idle">
                <g className="da-living-web__spider-leg">
                  <path d={WEB_SPIDER_LEGS_PATH} />
                  <path d={WEB_SPIDER_LEGS_PATH} transform="scale(-1 1)" />
                </g>
                {/* Body about 10 × 13 units: a lighter abdomen and the head above it. */}
                <ellipse className="da-living-web__spider-abdomen" cx="0" cy="2.2" rx="5" ry="4.6" />
                <ellipse className="da-living-web__spider-body" cx="0" cy="-3.6" rx="3.2" ry="2.6" />
              </g>
            </g>
          </g>
        </svg>
      </div>
    </div>
  );
}
