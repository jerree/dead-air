import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ComponentType, CSSProperties, ReactNode, RefObject } from "react";
import "./halloween.css";

// ---------------------------------------------------------------------------
// HalloweenLayer
//
// Decorative ambient layer. Mount it once per app. It plays one effect at a
// time in a fixed bat → spider → owl → cat → pumpkin → monster order. The
// layer is aria-hidden, holds nothing focusable, and never takes pointer
// events (see halloween.css).
//
// Timing: the bat starts 3 s after mount, then each effect starts 1.5 s after
// the previous one ends. Waiting pauses while the tab is hidden. Nothing is
// scheduled under prefers-reduced-motion: reduce.
//
// To add an effect: add its id to HalloweenEffectId, write a component that
// takes HalloweenEffectProps, and add one entry to HALLOWEEN_EFFECTS.
// ---------------------------------------------------------------------------

type HalloweenEffectId = "bat" | "spider" | "owl" | "cat" | "pumpkin" | "monster";

interface HalloweenEffectProps {
  /** Run time in ms. The effect must be invisible by the end of it. */
  durationMs: number;
}

interface HalloweenEffect {
  id: HalloweenEffectId;
  durationMs: number;
  Component: ComponentType<HalloweenEffectProps>;
}

const HALLOWEEN_EFFECTS: readonly HalloweenEffect[] = [
  { id: "bat", durationMs: 7000, Component: BatFlyby },
  { id: "spider", durationMs: 7600, Component: SpiderDrop },
  { id: "owl", durationMs: 6200, Component: OwlPerch },
  { id: "cat", durationMs: 7200, Component: BlackCat },
  { id: "pumpkin", durationMs: 6000, Component: EvilPumpkin },
  { id: "monster", durationMs: 7200, Component: PeekingMonster },
];

const FIRST_DELAY_MS = 3000;
const GAP_MS = 1500;

// ---------------------------------------------------------------------------
// Reduced motion
// ---------------------------------------------------------------------------

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
let reducedMotionList: MediaQueryList | null | undefined;

function getReducedMotionList(): MediaQueryList | null {
  if (reducedMotionList === undefined) {
    reducedMotionList =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia(REDUCED_MOTION_QUERY)
        : null;
  }
  return reducedMotionList;
}

function subscribeToReducedMotion(onChange: () => void): () => void {
  const list = getReducedMotionList();
  if (list === null) return () => undefined;
  list.addEventListener("change", onChange);
  return () => list.removeEventListener("change", onChange);
}

function getReducedMotion(): boolean {
  return getReducedMotionList()?.matches ?? false;
}

/** There is no motion preference to read on the server: assume reduced. */
function getServerReducedMotion(): boolean {
  return true;
}

// ---------------------------------------------------------------------------
// Scheduler
// ---------------------------------------------------------------------------

interface ActiveEffect {
  effect: HalloweenEffect;
  /** Unique per play, so a repeated effect always mounts fresh. */
  playId: number;
}

function useHalloweenScheduler(enabled: boolean): ActiveEffect | null {
  const [active, setActive] = useState<ActiveEffect | null>(null);
  // The sequence outlives each scheduling run, so a pause never resets it.
  const sequenceRef = useRef(0);
  const playIdRef = useRef(0);

  useEffect(() => {
    if (
      !enabled ||
      typeof window === "undefined" ||
      typeof document === "undefined"
    ) {
      return undefined;
    }

    // At most one timer: the wait before the next effect, or the end of the
    // effect that is playing.
    let timer: number | undefined;
    let playing = false;
    let waitMs = FIRST_DELAY_MS;
    let waitEndsAt = 0;

    const isHidden = () => document.visibilityState === "hidden";
    const now = () => window.performance.now();

    function clearTimer(): void {
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
    }

    function startWait(): void {
      if (playing || timer !== undefined || isHidden()) return;
      waitEndsAt = now() + waitMs;
      timer = window.setTimeout(play, waitMs);
    }

    function play(): void {
      timer = undefined;
      if (isHidden()) {
        // Never start an effect nobody can see. Play as soon as the tab returns.
        waitMs = 0;
        return;
      }
      const effect =
        HALLOWEEN_EFFECTS[sequenceRef.current % HALLOWEEN_EFFECTS.length];
      if (effect === undefined) return;
      sequenceRef.current += 1;
      playing = true;
      playIdRef.current += 1;
      setActive({ effect, playId: playIdRef.current });
      timer = window.setTimeout(finish, effect.durationMs);
    }

    function stopEffect(): void {
      clearTimer();
      playing = false;
      setActive(null);
      waitMs = GAP_MS;
    }

    function finish(): void {
      timer = undefined;
      stopEffect();
      startWait();
    }

    function onVisibilityChange(): void {
      if (!isHidden()) {
        startWait();
      } else if (playing) {
        // End the effect now. Its gap starts once the tab is visible again.
        stopEffect();
      } else if (timer !== undefined) {
        // Pause the wait and keep the time left.
        waitMs = Math.max(0, waitEndsAt - now());
        clearTimer();
      }
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    startWait();

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      clearTimer();
      setActive(null);
    };
  }, [enabled]);

  return enabled ? active : null;
}

// ---------------------------------------------------------------------------
// Layer
// ---------------------------------------------------------------------------

export function HalloweenLayer() {
  const reducedMotion = useSyncExternalStore(
    subscribeToReducedMotion,
    getReducedMotion,
    getServerReducedMotion,
  );
  const active = useHalloweenScheduler(!reducedMotion);
  // Contextual, not timed: independent of the scheduler above.
  const layerRef = useRef<HTMLDivElement>(null);
  const mummy = useMummyReveal(!reducedMotion, layerRef);
  // The success bats follow a booking reveal, never run beside one.
  const [bats, setBats] = useState<SuccessPlay | null>(null);
  const batsIdRef = useRef(0);
  const mummyPlayId = mummy.play?.playId;

  // A new reveal, or reduced motion, clears any bats still flying.
  useEffect(() => {
    if (mummyPlayId !== undefined || reducedMotion) setBats(null);
  }, [mummyPlayId, reducedMotion]);

  // The reveal has ended: capture which play it was before clearing it, and
  // if it was a booking, start the bats on that panel straight away.
  const onMummyDone = (playId: number): void => {
    const finished = mummy.play;
    mummy.finish(playId);
    if (reducedMotion || finished === null || finished.playId !== playId) return;
    if (finished.kind !== "booking") return;
    const start = measureSuccessPanel();
    if (start === null) return;
    batsIdRef.current += 1;
    setBats({ playId: batsIdRef.current, ...start });
  };

  const onBatsDone = (playId: number): void => {
    setBats((current) => (current !== null && current.playId === playId ? null : current));
  };

  // Contextual: a stone frame round a live voice error, while it appears.
  const tombstone = useErrorTombstone(!reducedMotion, layerRef);

  let content: ReactNode = null;
  if (active !== null) {
    const { Component, durationMs } = active.effect;
    content = <Component key={active.playId} durationMs={durationMs} />;
  }

  return (
    <div ref={layerRef} className="da-halloween" aria-hidden="true" role="presentation">
      {content}
      {mummy.play !== null && (
        <MummyRevealOverlay
          key={mummy.play.playId}
          play={mummy.play}
          overlayRef={mummy.overlayRef}
          onDone={onMummyDone}
        />
      )}
      {/* Never on screen with a reveal, even for the frame before the clear above. */}
      {bats !== null && mummy.play === null && !reducedMotion && (
        <SuccessBats key={bats.playId} play={bats} onDone={onBatsDone} />
      )}
      {tombstone.play !== null && !reducedMotion && (
        <ErrorTombstone
          key={tombstone.play.playId}
          play={tombstone.play}
          overlayRef={tombstone.overlayRef}
          onDone={tombstone.finish}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Bat flyby
// ---------------------------------------------------------------------------

/** One wing stroke, up or down, in ms. CSS alternates the direction. */
const BAT_FLAP_MS = 300;

/** The lead bat, then two smaller, quieter followers. */
const BAT_TRAIL = [
  { delayMs: 0, scale: 1, opacity: 0.85, y: 0 },
  { delayMs: 180, scale: 0.78, opacity: 0.68, y: 10 },
  { delayMs: 360, scale: 0.62, opacity: 0.55, y: -8 },
] as const;

function BatFlyby({ durationMs }: HalloweenEffectProps) {
  return (
    <>
      {BAT_TRAIL.map((bat) => {
        const style = {
          "--da-halloween-duration": `${durationMs}ms`,
          "--da-halloween-flap": `${BAT_FLAP_MS}ms`,
          // Enough strokes to cover the flight, so nothing is left looping.
          "--da-halloween-flaps": String(Math.ceil(durationMs / BAT_FLAP_MS)),
          // Followers start later, so they trail the lead across the screen.
          "--da-bat-duration": `${durationMs}ms`,
          "--da-bat-delay": `${bat.delayMs}ms`,
          "--da-bat-scale": String(bat.scale),
          "--da-bat-y": `${bat.y}px`,
          "--da-halloween-bat-opacity": String(bat.opacity),
        } as CSSProperties;

        return (
          <div className="da-halloween__bat" style={style} key={bat.delayMs}>
            <div className="da-halloween__bat-offset">
              <div className="da-halloween__bat-arc">
                <div className="da-halloween__bat-bob">
                  <BatSilhouette />
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
}

// Bat seen from the front in a 100 × 40 viewBox. One wing is drawn and
// mirrored for the other. The wing hinge (shoulder line) is y = 20.
const BAT_WING_PATH =
  "M48.5 17.5C40 11.5 30 8.4 20.5 9.4C13 10.2 6.6 12.6 1.5 17" +
  "C5.8 17.6 9.2 20.2 10.6 24C13.6 21.2 18.6 20.4 22.4 23.4" +
  "C26.4 21.6 31.6 22.8 34.6 27.4C38.4 25.2 44 26.2 48.5 29.5Z";

const BAT_BODY_PATH =
  "M47.6 12.2L46.4 6.6L49.2 10.6Q50 10.2 50.8 10.6L53.6 6.6L52.4 12.2" +
  "C54.8 13.6 55.6 17 54.6 20.5C54.2 25.5 52.4 31 50 33.5" +
  "C47.6 31 45.8 25.5 45.4 20.5C44.4 17 45.2 13.6 47.6 12.2Z";

/** Finger bones from the shoulder out to the wing tip and the scallop points. */
const BAT_VEINS_PATH =
  "M47 18Q26 12.5 3.5 16.6" +
  "M46.5 19Q28 17 11 23.4" +
  "M46.5 20.5Q34 20 22.6 23.2" +
  "M47 22Q40 22.6 34.8 27";

/** Short tufts along both flanks of the body. */
const BAT_FUR_PATH =
  "M45.5 16L44.6 15.6M45.4 19.5L44.4 19.4M46 24L45.1 24.4M47.2 28L46.4 28.6" +
  "M54.5 16L55.4 15.6M54.6 19.5L55.6 19.4M54 24L54.9 24.4M52.8 28L53.6 28.6";

const BAT_EAR_LIGHT_PATH = "M47 8.6L47.9 11.4L48.6 10.7ZM53 8.6L52.1 11.4L51.4 10.7Z";

const BAT_FANGS_PATH = "M49.3 16.3L49.6 17.4L49.9 16.3ZM50.1 16.3L50.4 17.4L50.7 16.3Z";

interface BatWingProps {
  mirrored: boolean;
}

/**
 * Both wings hinge on the shoulder in root coordinates. The right wing is the
 * left one mirrored inside its hinge group, and --da-halloween-wing-turn
 * mirrors its rotation, so the two flap as a pair.
 */
function BatWing({ mirrored }: BatWingProps) {
  const style = {
    "--da-halloween-wing-turn": mirrored ? "-1" : "1",
  } as CSSProperties;

  return (
    <g className="da-halloween__wing" style={style}>
      <g transform={mirrored ? "matrix(-1 0 0 1 100 0)" : undefined}>
        <path
          className="da-halloween__bat-membrane"
          d={BAT_WING_PATH}
          fill="url(#da-halloween-bat-membrane)"
          stroke="url(#da-halloween-bat-rim)"
        />
        <path className="da-halloween__bat-veins" d={BAT_VEINS_PATH} />
      </g>
    </g>
  );
}

function BatSilhouette() {
  return (
    <svg
      className="da-halloween__bat-svg"
      viewBox="0 0 100 40"
      focusable="false"
    >
      <defs>
        <linearGradient id="da-halloween-bat-membrane" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="da-halloween__bat-stop--membrane" />
          <stop offset="1" className="da-halloween__bat-stop--deep" />
        </linearGradient>
        <linearGradient id="da-halloween-bat-rim" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="da-halloween__bat-stop--rim" />
          <stop offset="0.6" className="da-halloween__bat-stop--rim da-halloween__bat-stop--fade" />
        </linearGradient>
        <radialGradient id="da-halloween-bat-body" cx="0.5" cy="0.3" r="0.7">
          <stop offset="0" className="da-halloween__bat-stop--lit" />
          <stop offset="0.55" className="da-halloween__bat-stop--fill" />
          <stop offset="1" className="da-halloween__bat-stop--deep" />
        </radialGradient>
      </defs>

      <BatWing mirrored={false} />
      <BatWing mirrored />

      <path
        className="da-halloween__bat-body"
        d={BAT_BODY_PATH}
        fill="url(#da-halloween-bat-body)"
        stroke="url(#da-halloween-bat-rim)"
      />
      <path className="da-halloween__bat-ear-light" d={BAT_EAR_LIGHT_PATH} />
      <path className="da-halloween__bat-fur" d={BAT_FUR_PATH} />
      <path className="da-halloween__bat-fangs" d={BAT_FANGS_PATH} />
      <g className="da-halloween__bat-eyes">
        <circle cx="48.6" cy="13.8" r="0.55" />
        <circle cx="51.4" cy="13.8" r="0.55" />
      </g>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Spider drop
// ---------------------------------------------------------------------------

/** One idle leg flex, out or back, in ms. CSS alternates the direction. */
const SPIDER_FLEX_MS = 1150;

function SpiderDrop({ durationMs }: HalloweenEffectProps) {
  const style = {
    "--da-halloween-duration": `${durationMs}ms`,
    "--da-halloween-leg-flex": `${SPIDER_FLEX_MS}ms`,
    // Leg phases start up to one full cycle (two flexes) early, so add two
    // flexes to be sure every leg moves until the effect ends.
    "--da-halloween-leg-flexes": String(
      Math.ceil(durationMs / SPIDER_FLEX_MS) + 2,
    ),
  } as CSSProperties;

  return (
    <div className="da-halloween__spider-scene" style={style}>
      <SpiderWeb />
      <div className="da-halloween__spider">
        <div className="da-halloween__spider-sway">
          <div className="da-halloween__spider-thread" />
          <SpiderSilhouette />
        </div>
      </div>
    </div>
  );
}

// --- Spider geometry --------------------------------------------------------
// Black widow hanging head down in a 64 × 64 viewBox. The thread meets the top
// of the abdomen at (32, 2), the hourglass sits on the abdomen, and the head
// (cephalothorax) is below it. Legs are described for the left side and
// mirrored for the right.

type Point = readonly [number, number];

const SPIDER_VIEW = 64;

/** Spines lean away from this point, roughly the middle of the body. */
const SPIDER_CORE: Point = [32, 30];

interface SpiderLeg {
  /** Coxa, knee, ankle, and tip of the left leg. */
  joints: readonly [Point, Point, Point, Point];
  /** Gait group of the left leg. Its right twin steps with the other group. */
  group: "a" | "b";
  /** Where the idle flex starts, as a fraction of one cycle. */
  phase: number;
  /** Catches the light along the femur. */
  lit: boolean;
}

const SPIDER_LEGS: readonly SpiderLeg[] = [
  // I, the front pair, reaches down past the head.
  { joints: [[26.8, 43], [19.5, 47.5], [13.5, 55.5], [11, 62]], group: "a", phase: 0, lit: true },
  // II spreads out and down.
  { joints: [[25.6, 40.8], [16, 41.5], [8.5, 47], [4, 54]], group: "b", phase: 0.55, lit: true },
  // III arches out to the side.
  { joints: [[25.6, 38], [17.5, 33], [10, 32.5], [5, 36]], group: "a", phase: 0.2, lit: false },
  // IV, the rear pair, reaches up beside the abdomen.
  { joints: [[26.8, 35.6], [17.5, 28.5], [11, 19.5], [8.5, 10]], group: "b", phase: 0.75, lit: true },
];

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function pointAt(from: Point, to: Point, t: number): Point {
  return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
}

function moveTo(point: Point): string {
  return `M${round(point[0])} ${round(point[1])}`;
}

function segment(from: Point, to: Point): string {
  return `${moveTo(from)}L${round(to[0])} ${round(to[1])}`;
}

/** A short spine leaving `from`→`to` at `t`, leaning toward `to` and away from the body. */
function spine(from: Point, to: Point, t: number): string {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const ux = (to[0] - from[0]) / length;
  const uy = (to[1] - from[1]) / length;
  const base = pointAt(from, to, t);
  const outward =
    -uy * (base[0] - SPIDER_CORE[0]) + ux * (base[1] - SPIDER_CORE[1]) >= 0
      ? 1
      : -1;
  const nx = -uy * outward;
  const ny = ux * outward;
  return segment(base, [
    base[0] + (ux * 0.55 + nx * 0.85) * 1.7,
    base[1] + (uy * 0.55 + ny * 0.85) * 1.7,
  ]);
}

interface SpiderLegArt {
  femur: string;
  tibia: string;
  tarsus: string;
  highlight: string | null;
  spines: string;
}

function drawLeg({ joints, lit }: SpiderLeg): SpiderLegArt {
  const [coxa, knee, ankle, tip] = joints;
  const lift = (point: Point): Point => [point[0], point[1] - 0.6];
  return {
    femur: segment(coxa, knee),
    tibia: segment(knee, ankle),
    tarsus: segment(ankle, tip),
    highlight: lit
      ? segment(lift(pointAt(coxa, knee, 0.2)), lift(pointAt(coxa, knee, 0.85)))
      : null,
    spines: spine(knee, ankle, 0.35) + spine(knee, ankle, 0.7) + spine(ankle, tip, 0.4),
  };
}

const SPIDER_LEG_ART = SPIDER_LEGS.map((leg) => ({ leg, art: drawLeg(leg) }));

/** Fine hairs on the abdomen's flanks, in degrees round it (0 = right, 90 = down). */
const SPIDER_HAIRS_PATH = [12, 28, 44, 136, 152, 168, -24, -156]
  .map((degrees) => {
    const angle = (degrees * Math.PI) / 180;
    const base: Point = [32 + 13 * Math.cos(angle), 18 + 16 * Math.sin(angle)];
    const nx = Math.cos(angle) / 13;
    const ny = Math.sin(angle) / 16;
    const normal = Math.hypot(nx, ny);
    return segment(base, [base[0] + (nx / normal) * 1.4, base[1] + (ny / normal) * 1.4]);
  })
  .join("");

const SPIDER_HOURGLASS_PATH =
  "M29.2 12.5Q32 13.6 34.8 12.5L32.8 18L34.8 23.5Q32 22.4 29.2 23.5L31.2 18Z";

const SPIDER_PALPS_PATH = "M28.6 44.4L26.7 47L27.3 50M35.4 44.4L37.3 47L36.7 50";

const SPIDER_FANGS_PATH = "M30.9 44.6Q30.1 46.6 30.7 48.4M33.1 44.6Q33.9 46.6 33.3 48.4";

// --- Web geometry -----------------------------------------------------------
// Corner web in a 140 × 100 viewBox. The thread drops from the hub, which CSS
// lines up with the spider. Spokes that run right leave the screen, so the web
// reads as fixed to the edge. Nothing reaches down-left, where the clock is.

const WEB_HUB: Point = [112, 2];

/** Spoke ends, clockwise from the right edge. */
const WEB_SPOKES: readonly Point[] = [
  [170, 5.2],
  [170, 60],
  [134, 78],
  [100, 40],
  [58, 56],
  [24, 34],
  [0, 6],
];

function onSpoke(end: Point, radius: number): Point {
  const length = Math.hypot(end[0] - WEB_HUB[0], end[1] - WEB_HUB[1]);
  return pointAt(WEB_HUB, end, radius / length);
}

/** Silk spans from spoke to spoke, each sagging a little toward the hub. */
function webArc(radius: number, spokes: readonly Point[]): string {
  const points = spokes.map((end) => onSpoke(end, radius));
  return points
    .map((point, index) => {
      if (index === 0) return moveTo(point);
      const sag = pointAt(pointAt(points[index - 1] as Point, point, 0.5), WEB_HUB, 0.14);
      return `Q${round(sag[0])} ${round(sag[1])} ${round(point[0])} ${round(point[1])}`;
    })
    .join("");
}

const WEB_SPOKES_PATH = WEB_SPOKES.map((end) => segment(WEB_HUB, end)).join("");

const WEB_ARCS_PATH =
  webArc(14, WEB_SPOKES) +
  webArc(28, WEB_SPOKES) +
  // The outer arc is broken where the short spoke stops.
  webArc(46, WEB_SPOKES.slice(1, 3)) +
  webArc(46, WEB_SPOKES.slice(4));

// --- Spider parts -----------------------------------------------------------

function SpiderWeb() {
  return (
    <svg
      className="da-halloween__spider-web"
      viewBox="0 0 140 100"
      focusable="false"
    >
      <path className="da-halloween__spider-web-spokes" d={WEB_SPOKES_PATH} />
      <path className="da-halloween__spider-web-arcs" d={WEB_ARCS_PATH} />
    </svg>
  );
}

interface SpiderLegViewProps {
  leg: SpiderLeg;
  art: SpiderLegArt;
  mirrored: boolean;
  taps: boolean;
}

/**
 * Three nested rotations about the coxa: the gait (drop, hang, and scurry),
 * an idle flex already under way at mount, and the hang taps on one leg.
 * The mirror for the right side sits inside them, so every rotation pivots
 * on the real coxa.
 */
function SpiderLegView({ leg, art, mirrored, taps }: SpiderLegViewProps) {
  const [coxa] = leg.joints;
  const originX = mirrored ? SPIDER_VIEW - coxa[0] : coxa[0];
  const group = mirrored ? (leg.group === "a" ? "b" : "a") : leg.group;
  const phase = mirrored ? (leg.phase + 0.5) % 1 : leg.phase;
  const style = {
    "--da-halloween-leg-origin": `${originX}px ${coxa[1]}px`,
    "--da-halloween-leg-turn": mirrored ? "-1" : "1",
    "--da-halloween-leg-phase": String(phase),
  } as CSSProperties;

  let drawing: ReactNode = (
    <>
      <path className="da-halloween__spider-femur" d={art.femur} />
      <path className="da-halloween__spider-tibia" d={art.tibia} />
      <path className="da-halloween__spider-tarsus" d={art.tarsus} />
      {art.highlight !== null && (
        <path className="da-halloween__spider-leg-light" d={art.highlight} />
      )}
      <path className="da-halloween__spider-hair" d={art.spines} />
    </>
  );
  if (mirrored) {
    drawing = (
      <g transform={`matrix(-1 0 0 1 ${SPIDER_VIEW} 0)`}>{drawing}</g>
    );
  }
  if (taps) {
    drawing = <g className="da-halloween__spider-leg-tap">{drawing}</g>;
  }

  return (
    <g
      className={`da-halloween__spider-leg da-halloween__spider-leg--${group}`}
      style={style}
    >
      <g className="da-halloween__spider-leg-flex">{drawing}</g>
    </g>
  );
}

function SpiderSilhouette() {
  return (
    <svg
      className="da-halloween__spider-svg"
      viewBox={`0 0 ${SPIDER_VIEW} ${SPIDER_VIEW}`}
      focusable="false"
    >
      <defs>
        <radialGradient id="da-halloween-spider-shell" cx="0.38" cy="0.3" r="0.78">
          <stop offset="0" className="da-halloween__stop--lit" />
          <stop offset="0.45" className="da-halloween__stop--fill" />
          <stop offset="1" className="da-halloween__stop--deep" />
        </radialGradient>
        <linearGradient id="da-halloween-spider-rim" x1="0" y1="0" x2="0.25" y2="1">
          <stop offset="0" className="da-halloween__stop--rim" />
          <stop offset="0.5" className="da-halloween__stop--rim da-halloween__stop--fade" />
        </linearGradient>
        <radialGradient id="da-halloween-spider-gloss">
          <stop offset="0" className="da-halloween__stop--gloss" />
          <stop offset="1" className="da-halloween__stop--gloss da-halloween__stop--fade" />
        </radialGradient>
        <radialGradient id="da-halloween-spider-hourglass-glow">
          <stop offset="0" className="da-halloween__stop--hourglass" />
          <stop offset="1" className="da-halloween__stop--hourglass da-halloween__stop--fade" />
        </radialGradient>
      </defs>

      {SPIDER_LEG_ART.map(({ leg, art }, index) => (
        <SpiderLegView key={`left-${index}`} leg={leg} art={art} mirrored={false} taps={index === 0} />
      ))}
      {SPIDER_LEG_ART.map(({ leg, art }, index) => (
        <SpiderLegView key={`right-${index}`} leg={leg} art={art} mirrored taps={false} />
      ))}

      <g className="da-halloween__spider-abdomen">
        <ellipse cx="32" cy="18" rx="13" ry="16" fill="url(#da-halloween-spider-shell)" />
        <ellipse cx="32" cy="18" rx="6.5" ry="9" fill="url(#da-halloween-spider-hourglass-glow)" />
        <path className="da-halloween__spider-hourglass" d={SPIDER_HOURGLASS_PATH} />
        <ellipse
          cx="26.5"
          cy="9.5"
          rx="4.4"
          ry="2.6"
          transform="rotate(-35 26.5 9.5)"
          fill="url(#da-halloween-spider-gloss)"
        />
        <ellipse
          className="da-halloween__spider-rim"
          cx="32"
          cy="18"
          rx="13"
          ry="16"
          stroke="url(#da-halloween-spider-rim)"
        />
        <path className="da-halloween__spider-hair" d={SPIDER_HAIRS_PATH} />
      </g>

      <path className="da-halloween__spider-palps" d={SPIDER_PALPS_PATH} />
      <path className="da-halloween__spider-fangs" d={SPIDER_FANGS_PATH} />
      <ellipse cx="32" cy="32.5" rx="2.4" ry="2.6" fill="url(#da-halloween-spider-shell)" />
      <ellipse cx="32" cy="39" rx="7.5" ry="6.5" fill="url(#da-halloween-spider-shell)" />
      <ellipse
        className="da-halloween__spider-rim"
        cx="32"
        cy="39"
        rx="7.5"
        ry="6.5"
        stroke="url(#da-halloween-spider-rim)"
      />
      <g className="da-halloween__spider-eyes">
        <circle cx="30.4" cy="43.2" r="0.75" />
        <circle cx="33.6" cy="43.2" r="0.75" />
        <circle className="da-halloween__spider-eye--small" cx="28.9" cy="42.2" r="0.5" />
        <circle className="da-halloween__spider-eye--small" cx="35.1" cy="42.2" r="0.5" />
      </g>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Owl perch
// ---------------------------------------------------------------------------

/** How long one scroll keeps the owl looking toward the page, in ms. */
const OWL_LOOK_MS = 850;

/** Window width from which the owl perches on top of the phone. */
const OWL_TOP_MIN_WIDTH = 900;
/** Owl box sizes in px. The box is square, like the viewBox. */
const OWL_TOP_SIZE = 108;
const OWL_SIDE_SIZE = 48;
/** Closest the owl comes to the window edges, in px. */
const OWL_EDGE = 8;
/** Where the drawing starts and ends across the box (wing to wing). */
const OWL_ART_LEFT = 0.18;
const OWL_ART_RIGHT = 0.82;

interface OwlPlacement {
  left: string;
  top: string;
  size: number;
  /** Perched on the phone's top border, rather than beside the phone. */
  onTop: boolean;
}

/** Used when there is no phone frame to perch on. */
const OWL_FALLBACK: OwlPlacement = {
  left: "clamp(4px, 2vw, 32px)",
  top: "clamp(160px, 30vh, 280px)",
  size: OWL_SIDE_SIZE,
  onTop: false,
};

function px(value: number): string {
  return `${round(value)}px`;
}

/** Left edge of the transcript text: the phone body's content box. */
function phoneTextLeft(phone: Element, rect: DOMRect): number {
  const body = phone.querySelector(".da-phone__body");
  if (body === null) return rect.left;
  const padding = Number.parseFloat(window.getComputedStyle(body).paddingLeft);
  return body.getBoundingClientRect().left + (Number.isFinite(padding) ? padding : 0);
}

/**
 * Beside the phone's left edge, a third of the way down: talons near the
 * frame and the body out in the gutter, on screen where the gutter allows.
 * If that would reach the transcript text, the owl moves further left, even
 * partly off screen, rather than getting smaller.
 */
function placeBesidePhone(phone: Element, rect: DOMRect): OwlPlacement {
  const size = OWL_SIDE_SIZE;
  const preferred = Math.max(2 - size * OWL_ART_LEFT, rect.left - size * 0.62);
  const clearOfText = phoneTextLeft(phone, rect) - 4 - size * OWL_ART_RIGHT;
  return {
    left: px(Math.min(preferred, clearOfText)),
    top: px(rect.top + rect.height * 0.33 - size / 2),
    size,
    onTop: false,
  };
}

/**
 * Perches the owl on the first phone frame. Wide windows: on the top border,
 * 45% of the way across, talons on the border and the body looming in the
 * gap above. Narrow windows: beside the left edge. Measured once at mount
 * because the effect is short. Never throws; falls back instead.
 */
function measureOwlPlacement(): OwlPlacement {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return OWL_FALLBACK;
  }
  try {
    const phone = document.querySelector(".da-phone");
    if (phone === null) return OWL_FALLBACK;
    const rect = phone.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return OWL_FALLBACK;
    const viewportWidth = window.innerWidth;
    const size = OWL_TOP_SIZE;
    const top = rect.top - size + 4;
    // Needs room above the phone. When the page is scrolled and there is
    // none, holding the owl 8px from the top would push it down over the
    // transcript, so it perches beside the phone instead.
    if (viewportWidth >= OWL_TOP_MIN_WIDTH && top >= OWL_EDGE) {
      const centred = rect.left + rect.width * 0.45 - size / 2;
      const left = Math.min(
        Math.max(OWL_EDGE, centred),
        viewportWidth - size - OWL_EDGE,
      );
      return { left: px(left), top: px(top), size, onTop: true };
    }
    return placeBesidePhone(phone, rect);
  } catch {
    return OWL_FALLBACK;
  }
}

function OwlPerch({ durationMs }: HalloweenEffectProps) {
  const [placement] = useState<OwlPlacement>(measureOwlPlacement);
  const [looking, setLooking] = useState(false);

  // A scroll anywhere turns the head toward the page for a moment. Each
  // scroll restarts the timer, so the owl looks back once scrolling stops.
  useEffect(() => {
    let timer: number | undefined;
    const options: AddEventListenerOptions = { passive: true, capture: true };

    function onScroll(): void {
      setLooking(true);
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = undefined;
        setLooking(false);
      }, OWL_LOOK_MS);
    }

    document.addEventListener("scroll", onScroll, options);
    return () => {
      document.removeEventListener("scroll", onScroll, options);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, []);

  const style = {
    "--da-halloween-duration": `${durationMs}ms`,
    left: placement.left,
    top: placement.top,
    width: `${placement.size}px`,
  } as CSSProperties;

  return (
    <div
      className={
        looking
          ? "da-halloween__owl da-halloween__owl--looking"
          : "da-halloween__owl"
      }
      style={style}
    >
      {/* On top of the phone, the frame's border is the perch. */}
      {!placement.onTop && <div className="da-halloween__owl-perch" />}
      <OwlSilhouette />
    </div>
  );
}

// --- Owl geometry -----------------------------------------------------------
// Great horned owl from the front in a 100 x 100 viewBox. The talons grip a
// perch line at y = 96.8, so a box set 4px below the phone's top border puts
// them on it. The head pivots at the neck, (50, 41), and looks down: eyes low
// under a heavy brow. Left parts are mirrored for the right. Light comes from
// the upper left.

/** Broad head with long ear tufts swept up and out. */
const OWL_HEAD_PATH =
  "M50 43.5C42 43.5 35 41.5 31.5 37C28.6 33 28.6 25 31 20.5" +
  "C28 15 25 8.5 20.5 2C27.5 7 33.5 12.5 39.5 17Q50 15.4 60.5 17" +
  "C66.5 12.5 72.5 7 79.5 2C75 8.5 72 15 69 20.5" +
  "C71.4 25 71.4 33 68.5 37C65 41.5 58 43.5 50 43.5Z";

/** Shafts down the tufts, and short tufts where the head meets the body. */
const OWL_HEAD_FEATHERS_PATH =
  "M23.4 5.2Q29.6 11.6 34.6 18.2M76.6 5.2Q70.4 11.6 65.4 18.2" +
  "M36.4 41.4L35.6 43.4M41 43L40.6 45M59 43L59.4 45M63.6 41.4L64.4 43.4";

/** Facial disc, sunk under the brows. */
const OWL_DISC_PATH =
  "M32.6 24C30.4 30 31.6 37.6 38 40.4C42.6 42.4 47.4 41.6 50 39.4" +
  "C52.6 41.6 57.4 42.4 62 40.4C68.4 37.6 69.6 30 67.4 24" +
  "Q58.6 21.8 50 27Q41.4 21.8 32.6 24Z";

/** Left brow: a heavy wedge sloping to the beak. Its lower edge hoods the eye. */
const OWL_BROW_PATH =
  "M31.6 21.6C37.2 21.8 44 23.8 49.8 26.8L50.6 31.4" +
  "C45 29.8 39.4 28.1 33.2 26.4Q31.4 25.6 31.6 21.6Z";

const OWL_BROW_LIGHT_PATH = "M32.4 21.9C37.6 22.2 43.8 24.1 49.4 27";

/** Sharp hooked beak; the lines are its lit ridge and the fold of the hook. */
const OWL_BEAK_PATH =
  "M50 29.4C52.4 30.6 53.4 33 52.8 35.6C52.3 37.8 51.2 39.6 50 41.6" +
  "C48.8 39.6 47.7 37.8 47.2 35.6C46.6 33 47.6 30.6 50 29.4Z";

const OWL_BEAK_LINES_PATH = "M49.3 31.2Q48.4 34.6 49.7 38.8M48.7 38.2Q50 39.1 51.3 38.2";

/** Hunched at the shoulders, tapering to the feet. */
const OWL_BODY_PATH =
  "M50 34.5C41 34.5 33 35.6 27.6 39C23.4 41.8 21.6 47 22 53.5" +
  "C22.6 65 28.2 77.5 36.6 86.8C39.6 89.8 44 91.2 50 91.4" +
  "C56 91.2 60.4 89.8 63.4 86.8C71.8 77.5 77.4 65 78 53.5" +
  "C78.4 47 76.6 41.8 72.4 39C67 35.6 59 34.5 50 34.5Z";

/** Tail tip resting on the perch between the feet. */
const OWL_TAIL_PATH = "M45.4 88.4L54.6 88.4L53 96.2L50 96.8L47 96.2Z";

/** Small notched chevrons in staggered rows down the chest. */
const OWL_CHEST_PATH = (
  [
    [42, 50], [50, 50], [58, 50], [46, 57], [54, 57], [42.5, 64],
    [50, 64], [57.5, 64], [46.5, 71], [53.5, 71], [50, 78],
  ] as const
)
  .map(([x, y]) => `M${round(x - 1.6)} ${y}l1.6 1.3 1.6-1.3`)
  .join("");

/** Left wing folded high at the shoulder, with notched primary tips. */
const OWL_WING_PATH =
  "M33.6 37.2C28.6 31.6 22.8 32 20.6 37.8C18 44 18.2 55.6 20.2 65.6" +
  "C21.8 73.8 25.2 81.4 29.4 87.6L30.2 91.4L32.2 88.6L34 92.4L35.6 89.2" +
  "L37.8 92.6C35 84 32 68 31.8 54C31.7 46 32.4 40.6 33.6 37.2Z";

const OWL_WING_FEATHERS_PATH = "M22.6 45.6Q23.6 62 30 82M26.4 40.6Q27.8 56 33 74";

/** Left foot: three thick toes, then hooked claws curling over the perch. */
const OWL_TOES_PATH =
  "M42.6 88.6Q41.2 92.4 40.6 96M44.4 88.8Q44.2 92.6 44.2 96.4M46.2 88.6Q47.2 92.4 47.8 96";

const OWL_CLAWS_PATH =
  "M40.6 96Q40.2 98.6 41.9 99.8M44.2 96.4Q44 99 45.6 100.2M47.8 96Q47.6 98.6 49.2 99.7";

const OWL_MIRROR = "matrix(-1 0 0 1 100 0)";

const OWL_EYE_Y = 30.2;
const OWL_EYE_RADIUS = 5;
const OWL_EYE_LEFT_X = 41.4;
const OWL_EYE_RIGHT_X = 58.6;
// --- Owl parts --------------------------------------------------------------

interface OwlEyeProps {
  cx: number;
  clipId: string;
  /** Which way the pupil sits toward the beak: 1 for the left eye, -1 for the right. */
  inward: 1 | -1;
}

/**
 * A dark socket with a faint, static amber glow, then the eye: amber iris
 * and a small pupil set low and toward the beak, so the owl stares down at
 * the page. The brow drawn later hoods its top. The lid is clipped to the
 * eye and rests hidden under the brow until it blinks.
 */
function OwlEye({ cx, clipId, inward }: OwlEyeProps) {
  const cy = OWL_EYE_Y;
  const r = OWL_EYE_RADIUS;
  return (
    <>
      <ellipse cx={cx} cy={cy} rx={7.4} ry={6.8} fill="url(#da-halloween-owl-socket)" />
      <circle cx={cx} cy={cy} r={7.6} fill="url(#da-halloween-owl-glow)" />
      <g className="da-halloween__owl-eye" clipPath={`url(#${clipId})`}>
        <circle cx={cx} cy={cy} r={r} fill="url(#da-halloween-owl-iris)" />
        <circle
          className="da-halloween__owl-pupil"
          cx={cx + 0.9 * inward}
          cy={cy + 1.2}
          r={1.7}
        />
        <circle className="da-halloween__owl-catchlight" cx={cx - 2} cy={cy - 0.2} r={0.55} />
        <rect
          className="da-halloween__owl-lid"
          x={cx - r}
          y={cy - r}
          width={r * 2}
          height={r * 2}
        />
      </g>
      <circle className="da-halloween__owl-eye-ring" cx={cx} cy={cy} r={r} />
    </>
  );
}
/** Gradients and eye clips. Fades keep their colour and drop to zero opacity. */
function OwlDefs() {
  return (
    <defs>
      <radialGradient id="da-halloween-owl-head" cx="0.42" cy="0.42" r="0.7">
        <stop offset="0" className="da-halloween__owl-stop--lit" />
        <stop offset="0.5" className="da-halloween__owl-stop--fill" />
        <stop offset="1" className="da-halloween__owl-stop--deep" />
      </radialGradient>
      <linearGradient id="da-halloween-owl-body" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0.45" className="da-halloween__owl-stop--fill" />
        <stop offset="1" className="da-halloween__owl-stop--deep" />
      </linearGradient>
      <linearGradient id="da-halloween-owl-wing" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" className="da-halloween__owl-stop--soft" />
        <stop offset="0.35" className="da-halloween__owl-stop--fill" />
        <stop offset="1" className="da-halloween__owl-stop--deep" />
      </linearGradient>
      <linearGradient id="da-halloween-owl-brow" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" className="da-halloween__owl-stop--lit" />
        <stop offset="1" className="da-halloween__owl-stop--deep" />
      </linearGradient>
      <radialGradient id="da-halloween-owl-disc">
        <stop offset="0" className="da-halloween__owl-stop--deep" />
        <stop offset="1" className="da-halloween__owl-stop--fill" />
      </radialGradient>
      <radialGradient id="da-halloween-owl-socket">
        <stop offset="0.6" className="da-halloween__owl-stop--deep" />
        <stop offset="1" className="da-halloween__owl-stop--deep da-halloween__owl-stop--fade" />
      </radialGradient>
      <radialGradient id="da-halloween-owl-glow">
        <stop offset="0.55" className="da-halloween__owl-stop--eye" stopOpacity={0.36} />
        <stop offset="1" className="da-halloween__owl-stop--eye da-halloween__owl-stop--fade" />
      </radialGradient>
      <radialGradient id="da-halloween-owl-iris" cx="0.5" cy="0.64" r="0.62">
        <stop offset="0" className="da-halloween__owl-stop--iris" />
        <stop offset="0.55" className="da-halloween__owl-stop--eye" />
        <stop offset="1" className="da-halloween__owl-stop--eye-edge" />
      </radialGradient>
      <radialGradient id="da-halloween-owl-sheen">
        <stop offset="0" className="da-halloween__owl-stop--sheen" />
        <stop offset="1" className="da-halloween__owl-stop--sheen da-halloween__owl-stop--fade" />
      </radialGradient>
      <radialGradient id="da-halloween-owl-shadow">
        <stop offset="0" className="da-halloween__owl-stop--deep" stopOpacity={0.9} />
        <stop offset="1" className="da-halloween__owl-stop--deep da-halloween__owl-stop--fade" />
      </radialGradient>
      <linearGradient id="da-halloween-owl-rim" x1="0" y1="0" x2="0.7" y2="1">
        <stop offset="0" className="da-halloween__owl-stop--rim" />
        <stop offset="0.5" className="da-halloween__owl-stop--rim da-halloween__owl-stop--fade" />
      </linearGradient>
      <clipPath id="da-halloween-owl-eye-left">
        <circle cx={OWL_EYE_LEFT_X} cy={OWL_EYE_Y} r={OWL_EYE_RADIUS} />
      </clipPath>
      <clipPath id="da-halloween-owl-eye-right">
        <circle cx={OWL_EYE_RIGHT_X} cy={OWL_EYE_Y} r={OWL_EYE_RADIUS} />
      </clipPath>
    </defs>
  );
}
function OwlSilhouette() {
  return (
    <svg className="da-halloween__owl-svg" viewBox="0 0 100 100" focusable="false">
      <OwlDefs />

      {/* Static: a soft shadow on the perch, the tail resting on it, and the talons gripping it. */}
      <ellipse cx="50" cy="97.4" rx="17" ry="2.8" fill="url(#da-halloween-owl-shadow)" />
      <path className="da-halloween__owl-body" d={OWL_TAIL_PATH} fill="url(#da-halloween-owl-body)" />
      <g className="da-halloween__owl-talons">
        <path d={OWL_TOES_PATH + OWL_CLAWS_PATH} />
        <path d={OWL_TOES_PATH + OWL_CLAWS_PATH} transform={OWL_MIRROR} />
      </g>

      <g className="da-halloween__owl-bob">
        <path className="da-halloween__owl-body" d={OWL_BODY_PATH} fill="url(#da-halloween-owl-body)" />
        <ellipse cx="50" cy="62" rx="12" ry="20" fill="url(#da-halloween-owl-sheen)" />
        <path className="da-halloween__owl-chest" d={OWL_CHEST_PATH} />

        <path className="da-halloween__owl-wing" d={OWL_WING_PATH} fill="url(#da-halloween-owl-wing)" />
        <path className="da-halloween__owl-feathers" d={OWL_WING_FEATHERS_PATH} />
        <path className="da-halloween__owl-rim" d={OWL_WING_PATH} stroke="url(#da-halloween-owl-rim)" />
        {/* The right wing is on the shadow side, so it has no rim light. */}
        <g transform={OWL_MIRROR}>
          <path className="da-halloween__owl-wing" d={OWL_WING_PATH} fill="url(#da-halloween-owl-wing)" />
          <path className="da-halloween__owl-feathers" d={OWL_WING_FEATHERS_PATH} />
        </g>

        <g className="da-halloween__owl-head">
          <g className="da-halloween__owl-look">
            <path d={OWL_HEAD_PATH} fill="url(#da-halloween-owl-head)" />
            <path className="da-halloween__owl-feathers" d={OWL_HEAD_FEATHERS_PATH} />
            <path className="da-halloween__owl-disc" d={OWL_DISC_PATH} fill="url(#da-halloween-owl-disc)" />
            <OwlEye cx={OWL_EYE_LEFT_X} clipId="da-halloween-owl-eye-left" inward={1} />
            <OwlEye cx={OWL_EYE_RIGHT_X} clipId="da-halloween-owl-eye-right" inward={-1} />
            <path d={OWL_BROW_PATH} fill="url(#da-halloween-owl-brow)" />
            <path d={OWL_BROW_PATH} fill="url(#da-halloween-owl-brow)" transform={OWL_MIRROR} />
            <path className="da-halloween__owl-feathers" d={OWL_BROW_LIGHT_PATH} />
            <path className="da-halloween__owl-beak" d={OWL_BEAK_PATH} />
            <path className="da-halloween__owl-feathers" d={OWL_BEAK_LINES_PATH} />
            <path className="da-halloween__owl-rim" d={OWL_HEAD_PATH} stroke="url(#da-halloween-owl-rim)" />
          </g>
        </g>
      </g>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Black cat
// ---------------------------------------------------------------------------

/**
 * Full gait cycles in one walk. Each diagonal leg pair plants once per cycle,
 * so the body moves two stance lengths per cycle.
 */
const CAT_CYCLES = 13;

/** Every leg pivot sits this many viewBox units above the ground. */
const CAT_LEG_LENGTH = 45;
const CAT_VIEW_WIDTH = 200;
/**
 * The longest stride allowed, in degrees each way. A 1920px window needs
 * about 35deg for the cat to clear the left edge at this size; wider windows
 * hit the cap.
 */
const CAT_MAX_SWING_DEG = 36;

interface CatWalk {
  /** Cat width in px, matching the CSS clamp for this window. */
  width: number;
  /** Leftward travel in px over the whole effect. */
  travel: number;
  /** Leg swing each side of vertical, in degrees. */
  swingDeg: number;
  /** How far the body sinks at each footfall, in viewBox units. */
  sink: number;
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Works out a stride that carries the cat one full window width, from the
 * right edge to off screen left, with the paws planted. A planted paw sweeps
 * back 2 × leg × sin(swing) units per stance, and the body moves two stances
 * per cycle, so the swing follows from the distance. The sink keeps the
 * planted paw on the ground as the leg tilts. Measured once at mount, like
 * the owl. On very wide windows the stride is capped, and the cat fades out
 * before it clears the left edge.
 */
function measureCatWalk(): CatWalk | null {
  if (typeof window === "undefined") return null;
  const viewport = window.innerWidth;
  // Same as the CSS: clamp(150px, 45vw, 210px) up to 600px, else clamp(210px, 18vw, 285px).
  const width =
    viewport <= 600
      ? clampNumber(viewport * 0.45, 150, 210)
      : clampNumber(viewport * 0.18, 210, 285);
  const pxPerUnit = width / CAT_VIEW_WIDTH;
  const unitsPerStanceSine = 4 * CAT_CYCLES * CAT_LEG_LENGTH;
  const sine = Math.min(
    Math.sin((CAT_MAX_SWING_DEG * Math.PI) / 180),
    viewport / pxPerUnit / unitsPerStanceSine,
  );
  const swing = Math.asin(sine);
  return {
    width,
    travel: unitsPerStanceSine * sine * pxPerUnit,
    swingDeg: (swing * 180) / Math.PI,
    sink: CAT_LEG_LENGTH * (1 - Math.cos(swing)),
  };
}

/** A devil cat walks left along the bottom edge, facing the way it goes. */
function BlackCat({ durationMs }: HalloweenEffectProps) {
  const [walk] = useState<CatWalk | null>(measureCatWalk);
  const cycleMs = durationMs / CAT_CYCLES;
  const style = {
    "--da-halloween-duration": `${durationMs}ms`,
    "--da-halloween-cat-cycle": `${round(cycleMs)}ms`,
    "--da-halloween-cat-half": `${round(cycleMs / 2)}ms`,
    "--da-halloween-cat-cycles": String(CAT_CYCLES),
    // The second pair starts half a cycle in, so it runs half a cycle more.
    "--da-halloween-cat-cycles-late": String(CAT_CYCLES + 0.5),
    "--da-halloween-cat-bobs": String(CAT_CYCLES * 2),
    // Without a window, the CSS defaults for this size apply instead.
    ...(walk === null
      ? {}
      : {
          width: `${round(walk.width)}px`,
          "--da-halloween-cat-travel": `${round(walk.travel)}px`,
          "--da-halloween-cat-swing": `${round(walk.swingDeg)}deg`,
          "--da-halloween-cat-sink": `${round(walk.sink)}px`,
        }),
  } as CSSProperties;

  return (
    <div className="da-halloween__cat" style={style}>
      <BlackCatSilhouette />
    </div>
  );
}

// --- Cat geometry -----------------------------------------------------------
// Devil cat walking left, in side view, in a 200 × 130 viewBox. The paws meet
// the ground at y = 127. Every leg pivots at y = 82, 45 units above it, at the
// shoulder or hip, and bends once lower down. The tail rises from the rump at
// (148, 66), bends at (167, 42), and hooks forward to an arrowhead. Light
// comes from the upper left.

/** Low, long torso from the chest to the rump. The legs hang behind it. */
const CAT_BODY_PATH =
  "M44 80C44 70 52 62.6 64 61.4C78 60 90 65 104 63C118 61 132 57 142 60" +
  "C152 63 156 73 152 84C149 92 142 95 132 95C116 95 100 93 84 94" +
  "C70 95 56 94 50 90C46 87.4 44 84 44 80Z";

/** Light along the spine. */
const CAT_BACK_LIGHT_PATH =
  "M60 63.4C74 61.8 88 66.4 104 64.6C118 62.8 131 59 140.6 61.6";

/** Neck joining the back of the head to the chest. */
const CAT_NECK_PATH = "M30 62C38 58 50 60 58 66L54 86C46 86 38 81 32 75Z";

/** Head in profile, muzzle pointing left. */
const CAT_HEAD_PATH =
  "M14 63C14 55 20 49 28.6 48.4C37 47.8 44.4 52.4 45.6 59.6C46.6 66 42.8 72.4 35.6 74.4" +
  "C30.4 75.8 24.4 75.2 20.4 72.6L15 70.6C12.4 69.6 11.6 67.2 12.4 65.4Z";

const CAT_HEAD_LIGHT_PATH = "M18 52C23 49.4 30.6 49.2 36.4 52";

/** Ears at the back of the skull, behind the horns: far, then near. */
const CAT_FAR_EAR_PATH = "M31.6 49.6L35.4 38.4L39.6 49Z";
const CAT_NEAR_EAR_PATH = "M37 50.2L43.2 37.4L45.4 54Z";

/** Large devil horns sweeping up and forward from the crown: far, then near. */
const CAT_FAR_HORN_PATH = "M28.6 49.6C28 41.4 29.8 33.4 24.6 25.6C32.6 30.4 36.6 38.4 36 49.4Z";
const CAT_NEAR_HORN_PATH = "M21 51C19.6 41.6 20.4 33 12 24C22.4 29.4 28.4 38.4 29 50Z";

/** The near eye in profile, and a sliver of the far eye past the brow. */
const CAT_EYE_PATH = "M21.4 61.4Q25.8 57.6 30.6 60.2Q26 64.2 21.4 61.4Z";
const CAT_FAR_EYE_PATH = "M14.6 59.8Q16 58.6 17.6 59.4Q16.2 60.8 14.6 59.8Z";

const CAT_NOSE_PATH = "M11.8 64.6L14.8 64.4L13.6 66.6Z";

/** Thick tail: up from the rump to the bend, then hooking forward. */
const CAT_TAIL_BASE_PATH = "M148 66C160 61 168 52 167 42";
const CAT_TAIL_TIP_PATH = "M167 42C166 34 159 30.4 151.6 32.2";

/** Large arrowhead, pointing along +x with its notch at the origin. */
const CAT_SPADE_PATH =
  "M0 0L2.8-2.4C3.8-7.4 2.6-12 1-13.4C8.6-12 16.8-6.4 23 0" +
  "C16.8 6.4 8.6 12 1 13.4C2.6 12 3.8 7.4 2.8 2.4Z";

/** Sets the arrowhead on the tail tip, turned along the tail's last stretch. */
const CAT_SPADE_TRANSFORM = "translate(151.6 32.2) rotate(166.3)";

/** Shifts a copy of the tail toward the light, as a rim along its upper edge. */
const CAT_TAIL_RIM_TRANSFORM = "translate(-1.4 -1.8)";

interface CatLegSpec {
  /** Shoulder or hip, where the whole leg swings. */
  pivot: Point;
  /** Wrist or hock, where the lower leg folds to lift the paw. */
  knee: Point;
  /** Pivot to knee, and knee to just above the paw. */
  upper: string;
  lower: string;
  upperWidth: number;
  lowerWidth: number;
  /** Paw centre and half-width; its sole sits on the ground at y = 127. */
  paw: readonly [number, number, number];
  /** Diagonal pair: a is the near foreleg and far hind leg, b the other two. */
  pair: "a" | "b";
  /** The far side of the body, drawn darker and behind. */
  far: boolean;
}

/** Far legs first, so the near ones overlap them. */
const CAT_LEGS: readonly CatLegSpec[] = [
  { pivot: [64, 82], knee: [65.4, 105], upper: "M64 82L65.4 105", lower: "M65.4 105L64.4 123.4", upperWidth: 6.4, lowerWidth: 4.2, paw: [63.6, 125.3, 4], pair: "b", far: true },
  { pivot: [130, 82], knee: [135.6, 108], upper: "M130 82Q134 95 135.6 108", lower: "M135.6 108L131.2 123.4", upperWidth: 7.4, lowerWidth: 4, paw: [130.2, 125.3, 4.2], pair: "a", far: true },
  { pivot: [58, 82], knee: [59.4, 105], upper: "M58 82L59.4 105", lower: "M59.4 105L58.4 123.4", upperWidth: 7, lowerWidth: 4.6, paw: [57.6, 125.2, 4.4], pair: "a", far: false },
  { pivot: [136, 82], knee: [141.6, 108], upper: "M136 82Q140 95 141.6 108", lower: "M141.6 108L137.2 123.4", upperWidth: 8, lowerWidth: 4.4, paw: [136.2, 125.2, 4.6], pair: "b", far: false },
];

// --- Cat parts --------------------------------------------------------------

interface CatLegProps {
  leg: CatLegSpec;
}

/**
 * The whole leg swings at the shoulder or hip; inside it, the lower leg folds
 * at the wrist or hock to lift the paw while it swings forward.
 */
function CatLeg({ leg }: CatLegProps) {
  const [cx, cy, rx] = leg.paw;
  const style = {
    "--da-halloween-cat-pivot": `${leg.pivot[0]}px ${leg.pivot[1]}px`,
    "--da-halloween-cat-knee": `${leg.knee[0]}px ${leg.knee[1]}px`,
  } as CSSProperties;
  const className =
    `da-halloween__cat-leg da-halloween__cat-leg--${leg.pair}` +
    (leg.far ? " da-halloween__cat-leg--far" : "");

  return (
    <g className={className} style={style}>
      <path className="da-halloween__cat-bone" d={leg.upper} strokeWidth={leg.upperWidth} />
      <g className="da-halloween__cat-leg-lower">
        <path className="da-halloween__cat-bone" d={leg.lower} strokeWidth={leg.lowerWidth} />
        <ellipse className="da-halloween__cat-paw" cx={cx} cy={cy} rx={rx} ry={1.8} />
      </g>
    </g>
  );
}

/** Gradients. Fades keep their colour and drop to zero opacity. */
function BlackCatDefs() {
  return (
    <defs>
      <linearGradient id="da-halloween-cat-body" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" className="da-halloween__cat-stop--lit" />
        <stop offset="0.4" className="da-halloween__cat-stop--fill" />
        <stop offset="1" className="da-halloween__cat-stop--deep" />
      </linearGradient>
      <radialGradient id="da-halloween-cat-head" cx="0.45" cy="0.25" r="0.8">
        <stop offset="0" className="da-halloween__cat-stop--lit" />
        <stop offset="0.55" className="da-halloween__cat-stop--fill" />
        <stop offset="1" className="da-halloween__cat-stop--deep" />
      </radialGradient>
      <linearGradient id="da-halloween-cat-horn" x1="0" y1="1" x2="0" y2="0">
        <stop offset="0" className="da-halloween__cat-stop--fill" />
        <stop offset="1" className="da-halloween__cat-stop--horn" />
      </linearGradient>
      <linearGradient id="da-halloween-cat-rim" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" className="da-halloween__cat-stop--rim" />
        <stop offset="0.45" className="da-halloween__cat-stop--rim da-halloween__cat-stop--fade" />
      </linearGradient>
      <radialGradient id="da-halloween-cat-glow">
        <stop offset="0" className="da-halloween__cat-stop--eye" stopOpacity={0.42} />
        <stop offset="1" className="da-halloween__cat-stop--eye da-halloween__cat-stop--fade" />
      </radialGradient>
      <radialGradient id="da-halloween-cat-shadow">
        <stop offset="0" className="da-halloween__cat-stop--shadow" />
        <stop offset="1" className="da-halloween__cat-stop--shadow da-halloween__cat-stop--fade" />
      </radialGradient>
    </defs>
  );
}
function BlackCatSilhouette() {
  return (
    <svg className="da-halloween__cat-svg" viewBox="0 0 200 130" focusable="false">
      <BlackCatDefs />

      {/* The contact shadow stays on the ground; everything else rides the stride. */}
      <ellipse cx="97" cy="127.4" rx="58" ry="2.8" fill="url(#da-halloween-cat-shadow)" />

      <g className="da-halloween__cat-bob">
        {CAT_LEGS.map((leg, index) => (
          <CatLeg key={index} leg={leg} />
        ))}

        <g className="da-halloween__cat-tail">
          <path className="da-halloween__cat-tail-base" d={CAT_TAIL_BASE_PATH} />
          <path className="da-halloween__cat-tail-rim" d={CAT_TAIL_BASE_PATH} transform={CAT_TAIL_RIM_TRANSFORM} />
          <g className="da-halloween__cat-tail-tip">
            <path className="da-halloween__cat-tail-end" d={CAT_TAIL_TIP_PATH} />
            <path className="da-halloween__cat-tail-rim" d={CAT_TAIL_TIP_PATH} transform={CAT_TAIL_RIM_TRANSFORM} />
            <g transform={CAT_SPADE_TRANSFORM}>
              <path className="da-halloween__cat-spade" d={CAT_SPADE_PATH} fill="url(#da-halloween-cat-body)" />
              <path className="da-halloween__cat-rim" d={CAT_SPADE_PATH} stroke="url(#da-halloween-cat-rim)" />
            </g>
          </g>
        </g>

        <path className="da-halloween__cat-body" d={CAT_BODY_PATH} fill="url(#da-halloween-cat-body)" />
        <path className="da-halloween__cat-light" d={CAT_BACK_LIGHT_PATH} />
        <path className="da-halloween__cat-rim" d={CAT_BODY_PATH} stroke="url(#da-halloween-cat-rim)" />
        <path d={CAT_NECK_PATH} fill="url(#da-halloween-cat-body)" />

        <g className="da-halloween__cat-head">
          <path className="da-halloween__cat-horn da-halloween__cat-horn--far" d={CAT_FAR_HORN_PATH} fill="url(#da-halloween-cat-horn)" />
          <path className="da-halloween__cat-ear--far" d={CAT_FAR_EAR_PATH} fill="url(#da-halloween-cat-head)" />
          <path d={CAT_NEAR_EAR_PATH} fill="url(#da-halloween-cat-head)" />
          <path className="da-halloween__cat-rim" d={CAT_NEAR_EAR_PATH} stroke="url(#da-halloween-cat-rim)" />
          <path d={CAT_HEAD_PATH} fill="url(#da-halloween-cat-head)" />
          <path className="da-halloween__cat-light" d={CAT_HEAD_LIGHT_PATH} />
          <path className="da-halloween__cat-rim" d={CAT_HEAD_PATH} stroke="url(#da-halloween-cat-rim)" />
          <path className="da-halloween__cat-horn" d={CAT_NEAR_HORN_PATH} fill="url(#da-halloween-cat-horn)" />
          <path className="da-halloween__cat-rim" d={CAT_NEAR_HORN_PATH} stroke="url(#da-halloween-cat-rim)" />
          <path className="da-halloween__cat-rim" d={CAT_FAR_HORN_PATH} stroke="url(#da-halloween-cat-rim)" />
          <circle cx="26" cy="61" r="5.4" fill="url(#da-halloween-cat-glow)" />
          <path className="da-halloween__cat-eye" d={CAT_EYE_PATH} />
          <ellipse className="da-halloween__cat-pupil" cx="26.2" cy="61" rx="0.7" ry="1.9" />
          <path className="da-halloween__cat-eye da-halloween__cat-eye--far" d={CAT_FAR_EYE_PATH} />
          <path className="da-halloween__cat-nose" d={CAT_NOSE_PATH} />
        </g>
      </g>
    </svg>
  );
}
// ---------------------------------------------------------------------------
// Evil pumpkin
// ---------------------------------------------------------------------------

/** Pointer distance from the face, in px, inside which the grin widens. */
const PUMPKIN_GRIN_RADIUS = 420;
/** Closer than this the eyes ease off, so they never jitter at the centre. */
const PUMPKIN_LOOK_FALLOFF = 60;

/**
 * A carved jack-o'-lantern in the bottom-right corner. As the pointer comes
 * near, its grin widens and its eyes follow. Pointer moves are coalesced to
 * one per frame and written straight into CSS variables on the element, so
 * React never re-renders and nothing hit-tests the pumpkin.
 */
function EvilPumpkin({ durationMs }: HalloweenEffectProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (element === null) return undefined;
    // Measured once: the pumpkin stays put in its corner.
    const box = element.getBoundingClientRect();
    const faceX = box.left + box.width * 0.5;
    const faceY = box.top + box.height * 0.62;
    let frame: number | undefined;
    let pointerX = 0;
    let pointerY = 0;

    const update = (): void => {
      frame = undefined;
      const dx = pointerX - faceX;
      const dy = pointerY - faceY;
      const distance = Math.hypot(dx, dy);
      const near = clampNumber(1 - distance / PUMPKIN_GRIN_RADIUS, 0, 1);
      // Smoothstep, so the grin eases in and out rather than snapping.
      const grin = near * near * (3 - 2 * near);
      const reach = Math.max(distance, PUMPKIN_LOOK_FALLOFF);
      element.style.setProperty("--da-halloween-pumpkin-grin", grin.toFixed(3));
      element.style.setProperty("--da-halloween-pumpkin-look-x", (dx / reach).toFixed(3));
      element.style.setProperty("--da-halloween-pumpkin-look-y", (dy / reach).toFixed(3));
    };

    const onPointerMove = (event: PointerEvent): void => {
      pointerX = event.clientX;
      pointerY = event.clientY;
      if (frame === undefined) frame = window.requestAnimationFrame(update);
    };

    document.addEventListener("pointermove", onPointerMove, { passive: true });
    return () => {
      document.removeEventListener("pointermove", onPointerMove);
      if (frame !== undefined) window.cancelAnimationFrame(frame);
    };
  }, []);

  const style = {
    "--da-halloween-duration": `${durationMs}ms`,
  } as CSSProperties;

  return (
    <div ref={ref} className="da-halloween__pumpkin" style={style}>
      <EvilPumpkinSilhouette />
    </div>
  );
}
// --- Pumpkin geometry -------------------------------------------------------
// Jack-o'-lantern from the front in a 220 × 190 viewBox, base on the ground
// at y = 187. Lopsided on purpose: the ribs are spaced unevenly and the body
// leans left. The jaw hinges at the left mouth corner, (46, 122), so the grin
// opens crooked, wider on the right. Light comes from the upper left.

/** Wide, squashed, heavy body with an uneven top. */
const PUMPKIN_BODY_PATH =
  "M108 46C94 38 72 38 54 46C30 56 12 76 8 104C4 132 16 158 38 173" +
  "C56 185 84 188 110 187C140 188 170 183 190 168C210 152 217 122 212 92" +
  "C207 64 186 44 160 38C140 34 120 38 108 46Z";

/** Deep grooves between the lobes, unevenly spaced. */
const PUMPKIN_RIBS_PATH =
  "M58 48C30 76 24 136 50 178M80 42C62 76 58 136 76 184M98 44C88 80 88 138 98 187" +
  "M120 42C128 80 130 138 124 187M142 38C162 74 166 134 152 184M166 42C194 72 200 128 182 174";

/** The lit wall on the right of each groove. */
const PUMPKIN_RIB_LIGHT_PATH =
  "M61 49C34 77 28 136 53 177M83 43C66 77 62 136 79 183M101 45C92 80 92 138 101 186" +
  "M123 43C131 80 133 138 127 186M145 39C165 75 169 134 155 183M169 43C197 73 203 128 185 173";

/** Soft light down the upper-left of each lobe. */
const PUMPKIN_LOBE_LIGHT_PATH =
  "M40 70C30 92 30 118 36 138M68 58C58 86 58 118 62 142M106 56C102 80 102 104 104 120" +
  "M140 54C148 80 150 104 148 124M172 60C184 82 188 106 186 124";

/** A gouge, a stitched scar, and a slash in the rind. */
const PUMPKIN_SCARS_PATH = "M24 96Q31 90 38 93M186 144L190 139L194 145L198 140M70 166Q78 170 86 168";

/** Thick stem, twisted and leaning, with a dry cut top. */
const PUMPKIN_STEM_PATH =
  "M97 50C95 38 97 24 103 13C107 6 116 3 123 8C118 15 116 25 117 35C118 43 118 47 116 51Z";
const PUMPKIN_STEM_GRAIN_PATH = "M101 48C100 36 103 23 109 13M110 49C109 37 111 23 117 10";

/** A vine curling off to the left, and one withered leaf drooping right. */
const PUMPKIN_VINE_PATH = "M100 45C88 40 78 32 81 23C84 15 94 17 92 25C91 29 86 29 86 25";
const PUMPKIN_LEAF_STALK_PATH = "M114 46C116 45 117 45 118 44";
const PUMPKIN_LEAF_PATH =
  "M118 44C126 34 140 30 150 34C147 37 147 42 142 44C138 46 136 50 130 49C125 48 121 47 118 44Z";
const PUMPKIN_LEAF_VEIN_PATH = "M120 44C128 40 138 37 148 35";
/** Left eye: a narrow, jagged slit slanting down toward the nose. */
const PUMPKIN_SLIT_EYE_PATH =
  "M40 79L55 82L61 78L73 86L81 84L93 95L80 97L71 92L62 95L52 88L44 86Z";
const PUMPKIN_SLIT_PUPIL_PATH = "M65 87L68.4 83.6L71.6 87.8L68.2 91.4Z";

/** Right eye: a deep hollow socket, its inner pit, and an ember core inside. */
const PUMPKIN_SOCKET_EYE_PATH =
  "M128 86C130 74 144 68 158 72C168 75 173 84 168 92C162 100 146 102 136 98C130 95 127 91 128 86Z";
const PUMPKIN_SOCKET_PIT_PATH =
  "M134 87C136 79 146 75 156 78C163 80 166 86 163 91C158 96 147 97 140 95C136 93 133.6 90 134 87Z";

/** A small angular notch, set left of centre. */
const PUMPKIN_NOSE_PATH = "M99 101L109 105L104 115L97 110Z";

/**
 * The grin, split at the bite line. The upper part stays put; the lower part
 * drops with the jaw. A fixed copy of the lower part sits behind the jaw, so
 * the gap that opens shows more glow, not rind.
 */
const PUMPKIN_MOUTH_UPPER_PATH =
  "M44 121C70 128 104 131 132 129C152 128 168 125 178 121" +
  "C164 134 140 142 112 143C84 143 60 136 44 121Z";
const PUMPKIN_MOUTH_LOWER_PATH =
  "M44 121C60 136 84 143 112 143C140 142 164 134 178 121" +
  "C170 138 150 152 118 154C86 155 60 144 44 121Z";

/** The lit cut edges, along the upper and lower lips only. */
const PUMPKIN_UPPER_LIP_PATH = "M44 121C70 128 104 131 132 129C152 128 168 125 178 121";
const PUMPKIN_LOWER_LIP_PATH = "M178 121C170 138 150 152 118 154C86 155 60 144 44 121";

/** Long, uneven, sharp teeth: hanging from the upper lip, rising from the lower. */
const PUMPKIN_UPPER_TEETH_PATH =
  "M55 124.2L67 125.6L61.6 141ZM76 127L93 128.8L86.4 147.4ZM100 129.2L114 129.8L108.6 140.4Z" +
  "M126 129.4L145 128.2L137.4 149.6ZM152 126.6L165 124.2L160.8 137.6Z";
const PUMPKIN_LOWER_TEETH_PATH =
  "M66 147.2L81 148.2L74.6 131.4ZM90 152.6L103 153L97.4 134.6Z" +
  "M117 154.4L134 153.4L126.4 133.6ZM143 149L157 143.6L150.6 132.8Z";

/** Corners curling up into a sneer; they pull outward as the grin widens. */
const PUMPKIN_LEFT_CORNER_PATH = "M46 121C39 118 35 112 33 105C38 110 42 114 50 118Z";
const PUMPKIN_RIGHT_CORNER_PATH = "M176 121C184 117 189 110 191 102C187 109 182 114 172 118Z";
// --- Pumpkin parts ----------------------------------------------------------

/** Gradients. Fades keep their colour and drop to zero opacity. */
function EvilPumpkinDefs() {
  return (
    <defs>
      <radialGradient id="da-halloween-pumpkin-skin" cx="0.36" cy="0.3" r="0.8">
        <stop offset="0" className="da-halloween__pumpkin-stop--lit" />
        <stop offset="0.5" className="da-halloween__pumpkin-stop--fill" />
        <stop offset="1" className="da-halloween__pumpkin-stop--deep" />
      </radialGradient>
      <linearGradient id="da-halloween-pumpkin-base" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0.5" className="da-halloween__pumpkin-stop--deep da-halloween__pumpkin-stop--fade" />
        <stop offset="1" className="da-halloween__pumpkin-stop--deep da-halloween__pumpkin-stop--base" />
      </linearGradient>
      <linearGradient id="da-halloween-pumpkin-rim" x1="0" y1="0" x2="0.6" y2="1">
        <stop offset="0" className="da-halloween__pumpkin-stop--rim" />
        <stop offset="0.45" className="da-halloween__pumpkin-stop--rim da-halloween__pumpkin-stop--fade" />
      </linearGradient>
      <radialGradient id="da-halloween-pumpkin-maw" cx="0.5" cy="0.38" r="0.72">
        <stop offset="0" className="da-halloween__pumpkin-stop--glow" />
        <stop offset="0.55" className="da-halloween__pumpkin-stop--ember" />
        <stop offset="1" className="da-halloween__pumpkin-stop--cut" />
      </radialGradient>
      <radialGradient id="da-halloween-pumpkin-hot" cx="0.5" cy="0.42" r="0.6">
        <stop offset="0" className="da-halloween__pumpkin-stop--hot" />
        <stop offset="1" className="da-halloween__pumpkin-stop--glow da-halloween__pumpkin-stop--fade" />
      </radialGradient>
      <radialGradient id="da-halloween-pumpkin-core">
        <stop offset="0" className="da-halloween__pumpkin-stop--hot" />
        <stop offset="0.5" className="da-halloween__pumpkin-stop--glow" />
        <stop offset="1" className="da-halloween__pumpkin-stop--glow da-halloween__pumpkin-stop--fade" />
      </radialGradient>
      <linearGradient id="da-halloween-pumpkin-stalk" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" className="da-halloween__pumpkin-stop--stem-lit" />
        <stop offset="0.55" className="da-halloween__pumpkin-stop--stem" />
        <stop offset="1" className="da-halloween__pumpkin-stop--stem-dark" />
      </linearGradient>
      <radialGradient id="da-halloween-pumpkin-socket">
        <stop offset="0" className="da-halloween__pumpkin-stop--cut" stopOpacity={0.85} />
        <stop offset="1" className="da-halloween__pumpkin-stop--cut da-halloween__pumpkin-stop--fade" />
      </radialGradient>
      <radialGradient id="da-halloween-pumpkin-shadow">
        <stop offset="0" className="da-halloween__pumpkin-stop--shadow" />
        <stop offset="1" className="da-halloween__pumpkin-stop--shadow da-halloween__pumpkin-stop--fade" />
      </radialGradient>
    </defs>
  );
}
interface PumpkinHoleProps {
  d: string;
  /** Draw the lit cut edge round the outline. Off where the outline is a seam. */
  edge?: boolean;
}

/** A carved opening: dark depth, the flickering ember light, and a lit cut edge. */
function PumpkinHole({ d, edge = false }: PumpkinHoleProps) {
  return (
    <>
      <path d={d} fill="url(#da-halloween-pumpkin-maw)" />
      <path className="da-halloween__pumpkin-ember" d={d} fill="url(#da-halloween-pumpkin-hot)" />
      {edge && <path className="da-halloween__pumpkin-cut-edge" d={d} />}
    </>
  );
}

function EvilPumpkinSilhouette() {
  return (
    <svg className="da-halloween__pumpkin-svg" viewBox="0 0 220 190" focusable="false">
      <EvilPumpkinDefs />
      <ellipse cx="112" cy="186" rx="98" ry="6" fill="url(#da-halloween-pumpkin-shadow)" />

      <g className="da-halloween__pumpkin-body">
        <path d={PUMPKIN_BODY_PATH} fill="url(#da-halloween-pumpkin-skin)" />
        <path d={PUMPKIN_BODY_PATH} fill="url(#da-halloween-pumpkin-base)" />
        <path className="da-halloween__pumpkin-lobe-light" d={PUMPKIN_LOBE_LIGHT_PATH} />
        <path className="da-halloween__pumpkin-rib" d={PUMPKIN_RIBS_PATH} />
        <path className="da-halloween__pumpkin-rib-light" d={PUMPKIN_RIB_LIGHT_PATH} />
        <path className="da-halloween__pumpkin-scar" d={PUMPKIN_SCARS_PATH} />
        <ellipse className="da-halloween__pumpkin-knot" cx="46" cy="152" rx="3.4" ry="2.6" />
        <path className="da-halloween__pumpkin-rim" d={PUMPKIN_BODY_PATH} stroke="url(#da-halloween-pumpkin-rim)" />
        <ellipse cx="107" cy="48" rx="24" ry="7" fill="url(#da-halloween-pumpkin-socket)" />
      </g>

      <g className="da-halloween__pumpkin-stem">
        <path className="da-halloween__pumpkin-vine" d={PUMPKIN_VINE_PATH} />
        <path d={PUMPKIN_STEM_PATH} fill="url(#da-halloween-pumpkin-stalk)" />
        <path className="da-halloween__pumpkin-stem-grain" d={PUMPKIN_STEM_GRAIN_PATH} />
        <ellipse className="da-halloween__pumpkin-stem-cut" cx="113" cy="8.4" rx="9.6" ry="3" transform="rotate(-14 113 8.4)" />
        <path className="da-halloween__pumpkin-rim" d={PUMPKIN_STEM_PATH} stroke="url(#da-halloween-pumpkin-rim)" />
        <path className="da-halloween__pumpkin-vine" d={PUMPKIN_LEAF_STALK_PATH} />
        <path className="da-halloween__pumpkin-leaf" d={PUMPKIN_LEAF_PATH} />
        <path className="da-halloween__pumpkin-leaf-vein" d={PUMPKIN_LEAF_VEIN_PATH} />
      </g>
      <g className="da-halloween__pumpkin-face">
        <g className="da-halloween__pumpkin-eye">
          <PumpkinHole d={PUMPKIN_SLIT_EYE_PATH} edge />
          <g className="da-halloween__pumpkin-look">
            <path className="da-halloween__pumpkin-pupil" d={PUMPKIN_SLIT_PUPIL_PATH} />
          </g>
        </g>
        <g className="da-halloween__pumpkin-eye">
          <PumpkinHole d={PUMPKIN_SOCKET_EYE_PATH} edge />
          <path className="da-halloween__pumpkin-pit" d={PUMPKIN_SOCKET_PIT_PATH} />
          <g className="da-halloween__pumpkin-look">
            <circle cx="149" cy="86.6" r="5.6" fill="url(#da-halloween-pumpkin-core)" />
          </g>
        </g>
        <PumpkinHole d={PUMPKIN_NOSE_PATH} edge />

        <g className="da-halloween__pumpkin-corner da-halloween__pumpkin-corner--left">
          <PumpkinHole d={PUMPKIN_LEFT_CORNER_PATH} edge />
        </g>
        <g className="da-halloween__pumpkin-corner da-halloween__pumpkin-corner--right">
          <PumpkinHole d={PUMPKIN_RIGHT_CORNER_PATH} edge />
        </g>

        <g className="da-halloween__pumpkin-mouth">
          <PumpkinHole d={PUMPKIN_MOUTH_UPPER_PATH} />
          {/* The fixed throat: the jaw drops away from it, so the gap glows. */}
          <PumpkinHole d={PUMPKIN_MOUTH_LOWER_PATH} />
          <g className="da-halloween__pumpkin-jaw">
            <PumpkinHole d={PUMPKIN_MOUTH_LOWER_PATH} />
            <path className="da-halloween__pumpkin-teeth" d={PUMPKIN_LOWER_TEETH_PATH} />
            <path className="da-halloween__pumpkin-cut-edge" d={PUMPKIN_LOWER_LIP_PATH} />
          </g>
          <path className="da-halloween__pumpkin-teeth" d={PUMPKIN_UPPER_TEETH_PATH} />
          <path className="da-halloween__pumpkin-cut-edge" d={PUMPKIN_UPPER_LIP_PATH} />
        </g>
      </g>
    </svg>
  );
}
// ---------------------------------------------------------------------------
// Peeking monster
// ---------------------------------------------------------------------------

const MONSTER_VIEW_WIDTH = 240;
/**
 * The panel's top edge in viewBox units. The placement below puts the edge
 * 94% of the width down the box, which is always 0.94 × 240.
 */
const MONSTER_EDGE_Y = 225.6;
/** Top of the skull and centre of the face, in viewBox units, fully risen. */
const MONSTER_CROWN_Y = 40;
const MONSTER_FACE_CENTER: Point = [120, 100];
/** Room kept between the crown and the top of the window, in px. */
const MONSTER_CROWN_MARGIN = 6;
/** The fingers may hang this far below the edge, in px; the clip sits there. */
const MONSTER_CLIP_BELOW_EDGE = 16;
/** Closer than this the eye eases off, so it never jitters at the centre. */
const MONSTER_LOOK_FALLOFF = 60;

interface MonsterPlacement {
  left: number;
  top: number;
  /** Box width in px; the height follows the 240 × 280 viewBox. */
  size: number;
  /** Height of the clip wrapper: the panel's top edge plus 16px. */
  clipHeight: number;
  /**
   * How far the risen head and shoulders stop short, in viewBox units, so
   * the crown stays inside the window when there is little room above the
   * panel. 0 when it fits.
   */
  rest: number;
}

/** Same as the CSS: clamp(200px, 68vw, 280px) up to 600px, else clamp(220px, 17.5vw, 250px). */
function monsterSize(viewport: number): number {
  return viewport <= 600
    ? clampNumber(viewport * 0.68, 200, 280)
    : clampNumber(viewport * 0.175, 220, 250);
}

/** Longest stop-short allowed, so the chin always clears the edge. */
const MONSTER_MAX_REST = 60;

/**
 * Lines the box up so the hands grip the panel's top edge near its
 * top-right corner: left = right − 0.78 × size, top = edge − 0.94 × size.
 * The clip wrapper ends 16px below the edge, so everything lower is hidden
 * behind the panel. If the risen crown would leave the top of the window,
 * the head and shoulders stop short by `rest`. Measured once at mount.
 * Without a phone it uses an edge 18% down the window at its right. Never
 * throws.
 */
function measureMonsterPlacement(): MonsterPlacement | null {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return null;
  }
  const viewport = window.innerWidth;
  const size = monsterSize(viewport);
  const unit = size / MONSTER_VIEW_WIDTH;
  const place = (right: number, edge: number): MonsterPlacement => {
    const top = edge - size * 0.94;
    const crown = top + MONSTER_CROWN_Y * unit;
    const rest = clampNumber((MONSTER_CROWN_MARGIN - crown) / unit, 0, MONSTER_MAX_REST);
    return {
      left: right - size * 0.78,
      top,
      size,
      clipHeight: edge + MONSTER_CLIP_BELOW_EDGE,
      rest,
    };
  };
  const fallback = (): MonsterPlacement => place(viewport, window.innerHeight * 0.18);
  try {
    const phone = document.querySelector(".da-phone");
    if (phone === null) return fallback();
    const rect = phone.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return fallback();
    return place(rect.right, rect.top);
  } catch {
    return fallback();
  }
}


/**
 * A gaunt monster hides behind the panel's top edge. Its hands come up and
 * grip the edge, it drags itself up to peek over, watches and blinks, then
 * sinks back head first and lets go last. The timeline is all CSS. The
 * pointer only steers its lit eye and a slight tilt of the head: moves are
 * coalesced to one per frame and written into CSS variables, so React never
 * re-renders.
 */
function PeekingMonster({ durationMs }: HalloweenEffectProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [placement] = useState<MonsterPlacement | null>(measureMonsterPlacement);

  useEffect(() => {
    const element = ref.current;
    if (element === null || placement === null) return undefined;
    const unit = placement.size / MONSTER_VIEW_WIDTH;
    // Where the face rests when it peeks; measured once.
    const faceX = placement.left + MONSTER_FACE_CENTER[0] * unit;
    const faceY = placement.top + (MONSTER_FACE_CENTER[1] + placement.rest) * unit;
    let frame: number | undefined;
    let pointerX = 0;
    let pointerY = 0;

    const update = (): void => {
      frame = undefined;
      const dx = pointerX - faceX;
      const dy = pointerY - faceY;
      const reach = Math.max(Math.hypot(dx, dy), MONSTER_LOOK_FALLOFF);
      element.style.setProperty("--da-halloween-monster-look-x", (dx / reach).toFixed(3));
      element.style.setProperty("--da-halloween-monster-look-y", (dy / reach).toFixed(3));
    };

    const onPointerMove = (event: PointerEvent): void => {
      pointerX = event.clientX;
      pointerY = event.clientY;
      if (frame === undefined) frame = window.requestAnimationFrame(update);
    };

    document.addEventListener("pointermove", onPointerMove, { passive: true });
    return () => {
      document.removeEventListener("pointermove", onPointerMove);
      if (frame !== undefined) window.cancelAnimationFrame(frame);
    };
  }, [placement]);

  const clipStyle =
    placement === null ? undefined : { height: `${round(placement.clipHeight)}px` };
  const style = {
    "--da-halloween-duration": `${durationMs}ms`,
    ...(placement === null
      ? {}
      : {
          left: `${round(placement.left)}px`,
          top: `${round(placement.top)}px`,
          width: `${round(placement.size)}px`,
          "--da-halloween-monster-rest": `${round(placement.rest)}px`,
        }),
  } as CSSProperties;

  // The clip ends 16px below the panel's top edge: everything lower is behind
  // the panel, except the fingertips curling over it.
  return (
    <div className="da-halloween__monster-clip" style={clipStyle}>
      <div ref={ref} className="da-halloween__monster" style={style}>
        <PeekingMonsterSilhouette />
      </div>
    </div>
  );
}
// --- Monster geometry -------------------------------------------------------
// Gaunt monster behind the panel, in a 240 × 280 viewBox. The panel's top
// edge is the line y = 225.6, ending at its right corner, x = 187.2. Both
// hands grip that edge, the right a little higher; the head peeks over
// between them. The neck runs down from under the jaw into the shoulders,
// and the arms run down from the shoulders behind the hands, so nothing
// crosses the face. Below the edge everything is clipped. The face paths are
// drawn round (122, 126) and moved by MONSTER_HEAD_OFFSET so the face centre
// sits at (120, 100) and the crown at y = 40. Light comes from the top right.

/** Elongated skull narrowing to a long chin. */
const MONSTER_HEAD_PATH =
  "M124 66C142 66 154 80 156 98C157 108 156 116 154 122C152 134 147 146 145 156" +
  "C141 172 131 186 121 186C111 186 104 174 100 162C96 150 92 136 90 124" +
  "C88 110 91 94 96 85C102 72 112 66 124 66Z";

/** Pointed ears: the left one upright, the right one partly folded. */
const MONSTER_EARS_PATH =
  "M93 113C85 105 79 95 76 82C84 88 90 96 95 104Z" +
  "M153 110C161 101 167 93 170 85C172 92 170 98 166 102C163 105 159 108 155 116Z";
const MONSTER_EAR_SHADOW_PATH = "M90 106C86 100 83 94 81 88M160 104C163 100 165 96 167 92";

/** Heavy brow ridges: high over the wide eye, low over the sunken one. */
const MONSTER_BROWS_PATH =
  "M98 106C102 98 112 95 121 100C115 102 108 104 100 109Z" +
  "M126 104C133 99 143 98 151 102C145 106 136 108 128 109Z";
const MONSTER_BROW_LIGHT_PATH = "M99 104C104 99 112 97 119 99.6M127 102.4C134 99.4 142 99 149 101.6";

/** The sunken eye: a narrow, dim slit. */
const MONSTER_SLIT_EYE_PATH = "M132 113.8C136 112.2 141 112 145.6 113.4C141 115.2 136 115.6 132 113.8Z";

/** Long hooked nose with a pinched bridge, and its shadowed side. */
const MONSTER_NOSE_PATH =
  "M121 112C123 122 125 136 125 146C125 151 121 154 116 153" +
  "C113 152.4 112.6 150 115 149.4C119 148.6 120 144 119.6 136C119.2 128 118.6 120 121 112Z";
const MONSTER_NOSE_SHADOW_PATH = "M123.4 118C125.4 128 126.6 138 126 146M116.6 150.6C118 151.6 120 151.6 121.6 150.4";

/** Deep folds from nose to mouth, and light on the sharp cheekbones. */
const MONSTER_FOLDS_PATH = "M114 152C108 156 104 162 104 168M128 150C134 154 138 160 139 166";
const MONSTER_CHEEK_LIGHT_PATH = "M93 126C96 122 101 120 106 121M150 121C152 119 154 118 155.4 119";

/** Thin parted lips, with needle teeth barely showing. */
const MONSTER_MOUTH_PATH =
  "M106 167C112 165 122 165.4 130 166C134 166.4 137 167 139 168" +
  "C134 169 128 169.4 122 169.2C114 169 109 168.6 106 167Z";
const MONSTER_TEETH_PATH =
  "M112 166.2L112.7 168.9L113.4 166.1ZM118.2 165.9L118.8 168.7L119.5 165.9Z" +
  "M124.8 166.1L125.4 168.6L126 166.2ZM131 166.5L131.6 168.7L132.2 166.7Z";
const MONSTER_LIPS_PATH = "M105 166C112 163.6 124 163.6 140 167M108 169.8C116 171.8 128 171.8 137 169.4";

/** Forehead lines, crow's feet, and a few dark veins at the temple. */
const MONSTER_WRINKLES_PATH =
  "M104 86C112 84 124 84 136 86M102 92C112 90 126 90 140 92M98 113L94 111M98 117L94 118";
const MONSTER_VEINS_PATH = "M150 88C152 94 151 100 153 106M151 96C154 97 156 99 157 102";

/** Sparse, stringy hair falling over the forehead and the right temple. */
const MONSTER_HAIR_PATH =
  "M124 66C116 72 110 82 106 98M128 66C122 74 118 86 116 102M132 67C130 76 128 88 128 98" +
  "M140 70C146 80 150 92 154 108M118 68C108 74 100 86 96 100M136 68C138 78 140 90 142 100";
/** Moves the face paths so the face centre sits at (120, 100). */
const MONSTER_HEAD_OFFSET = "translate(-2 -26)";

/**
 * Sinewy neck from inside the jaw down into the shoulders, drawn behind the
 * head so it never crosses the face, with the two neck cords meeting at the
 * breastbone.
 */
const MONSTER_NECK_PATH =
  "M102 104C104 124 103 144 100 162C98 172 96 180 92 188L148 188" +
  "C144 180 142 172 140 162C137 144 136 124 138 104Z";
const MONSTER_NECK_CORDS_PATH = "M106 156C110 166 116 176 120 186M134 156C130 166 124 176 120 186";

/** Bony, hunched shoulders below the head, running down behind the edge. */
const MONSTER_BODY_PATH =
  "M92 182C76 184 60 190 50 200C42 208 38 218 36 234L36 300L204 300L204 234" +
  "C202 218 198 208 190 200C180 190 164 184 148 182Z";
const MONSTER_COLLAR_LIGHT_PATH = "M60 198C76 194 98 194 116 198M124 198C142 194 162 194 180 198";

/** Upper arms from each shoulder down behind its hand, out of sight below the edge. */
const MONSTER_ARMS_PATH =
  "M52 196C42 206 36 222 36 246L56 246C56 228 60 214 68 204Z" +
  "M188 196C198 206 204 222 204 246L184 246C184 228 180 214 172 204Z";

/** The right hand is the left one mirrored, gripping 3 units higher. */
const MONSTER_RIGHT_HAND = "matrix(-1 0 0 1 240 -3)";

/** Back of the left hand, above the edge, with tendons and knuckles. */
const MONSTER_HAND_PATH = "M56 226C56 216 60 208 68 204C74 201 86 201 92 204C96 208 98 216 98 226Z";

const MONSTER_TENDONS_PATH = "M70 206L62 222M76 205L72 222M82 205L82 222M88 206L91 222";
const MONSTER_KNUCKLES_PATH =
  "M59.6 223Q62 221.4 64.4 223M69.6 222.6Q72 221 74.4 222.6" +
  "M79.6 222.6Q82 221 84.4 222.6M88.8 223Q91 221.6 93.2 223";

/** Knuckle line on the edge: the fingers fold over it, out of the hand above. */
const MONSTER_KNUCKLE_Y = 224;

/** Four long fingers hooked over the edge, the middle one longest, and the thumb. */
const MONSTER_FINGERS: readonly { d: string; width: number }[] = [
  { d: "M62 224L61.4 230.4Q61 234.6 62.6 237", width: 5 },
  { d: "M72 223.6L71.6 231Q71.4 235.6 73 238.4", width: 5.4 },
  { d: "M82 223.6L82 230.8Q82.2 235.2 83.8 237.8", width: 5.2 },
  { d: "M91 224L91.4 230Q91.8 233.8 93.4 236", width: 4.4 },
];
const MONSTER_THUMB_PATH = "M97 219Q100.6 223 100 229";

/** Cracked, yellowed nails at the fingertips. */
const MONSTER_NAILS_PATH =
  "M62.4 235.2L62.8 237.2M72.8 236.4L73.2 238.6M83.6 235.8L84 237.8M93.2 234.2L93.6 236.2";
const MONSTER_NAIL_CRACKS_PATH = "M61.8 236L63.4 236.4M72.2 237.2L73.8 237.6M83 236.6L84.6 237";
// --- Monster parts ----------------------------------------------------------

/** Gradients. Fades keep their colour and drop to zero opacity. */
function PeekingMonsterDefs() {
  return (
    <defs>
      <radialGradient id="da-halloween-monster-skin" cx="0.62" cy="0.26" r="0.85">
        <stop offset="0" className="da-halloween__monster-stop--light" />
        <stop offset="0.5" className="da-halloween__monster-stop--skin" />
        <stop offset="1" className="da-halloween__monster-stop--deep" />
      </radialGradient>
      <linearGradient id="da-halloween-monster-limb" x1="1" y1="0" x2="0" y2="1">
        <stop offset="0" className="da-halloween__monster-stop--light" />
        <stop offset="0.45" className="da-halloween__monster-stop--skin" />
        <stop offset="1" className="da-halloween__monster-stop--deep" />
      </linearGradient>
      <linearGradient id="da-halloween-monster-rim" x1="1" y1="0" x2="0.35" y2="0.75">
        <stop offset="0" className="da-halloween__monster-stop--rim" />
        <stop offset="0.5" className="da-halloween__monster-stop--rim da-halloween__monster-stop--fade" />
      </linearGradient>
      <radialGradient id="da-halloween-monster-socket">
        <stop offset="0.35" className="da-halloween__monster-stop--cut" stopOpacity={0.9} />
        <stop offset="1" className="da-halloween__monster-stop--cut da-halloween__monster-stop--fade" />
      </radialGradient>
      <radialGradient id="da-halloween-monster-hollow">
        <stop offset="0" className="da-halloween__monster-stop--deep" stopOpacity={0.75} />
        <stop offset="1" className="da-halloween__monster-stop--deep da-halloween__monster-stop--fade" />
      </radialGradient>
      <radialGradient id="da-halloween-monster-eye" cx="0.45" cy="0.42" r="0.62">
        <stop offset="0" className="da-halloween__monster-stop--eye-hot" />
        <stop offset="0.55" className="da-halloween__monster-stop--eye" />
        <stop offset="1" className="da-halloween__monster-stop--eye-edge" />
      </radialGradient>
      <radialGradient id="da-halloween-monster-halo">
        <stop offset="0" className="da-halloween__monster-stop--eye" stopOpacity={0.32} />
        <stop offset="1" className="da-halloween__monster-stop--eye da-halloween__monster-stop--fade" />
      </radialGradient>
      <radialGradient id="da-halloween-monster-grip">
        <stop offset="0" className="da-halloween__monster-stop--cut" stopOpacity={0.6} />
        <stop offset="1" className="da-halloween__monster-stop--cut da-halloween__monster-stop--fade" />
      </radialGradient>
      {/* Everything above the panel's top edge; below it is behind the panel. */}
      <clipPath id="da-halloween-monster-behind">
        <rect x="-60" y="-200" width="360" height={MONSTER_EDGE_Y + 200} />
      </clipPath>
    </defs>
  );
}
function PeekingMonsterSilhouette() {
  return (
    <svg className="da-halloween__monster-svg" viewBox="0 0 240 280" focusable="false">
      <PeekingMonsterDefs />

      {/* Clipped at the edge: the body and the backs of the hands come from behind it. */}
      <g clipPath="url(#da-halloween-monster-behind)">
        <g className="da-halloween__monster-body">
          <g className="da-halloween__monster-shoulders">
            <path className="da-halloween__monster-neck" d={MONSTER_NECK_PATH} fill="url(#da-halloween-monster-limb)" />
            <path className="da-halloween__monster-light" d={MONSTER_NECK_CORDS_PATH} />
            <path d={MONSTER_BODY_PATH} fill="url(#da-halloween-monster-limb)" />
            <path className="da-halloween__monster-arm" d={MONSTER_ARMS_PATH} fill="url(#da-halloween-monster-limb)" />
            <path className="da-halloween__monster-light" d={MONSTER_COLLAR_LIGHT_PATH} />
            <path className="da-halloween__monster-rim" d={MONSTER_BODY_PATH} stroke="url(#da-halloween-monster-rim)" />
            <path className="da-halloween__monster-rim" d={MONSTER_ARMS_PATH} stroke="url(#da-halloween-monster-rim)" />
          </g>
          <g className="da-halloween__monster-head">
          <g className="da-halloween__monster-tilt">
            <g transform={MONSTER_HEAD_OFFSET}>
              <path className="da-halloween__monster-ear" d={MONSTER_EARS_PATH} fill="url(#da-halloween-monster-skin)" />
              <path className="da-halloween__monster-fold" d={MONSTER_EAR_SHADOW_PATH} />
              <path d={MONSTER_HEAD_PATH} fill="url(#da-halloween-monster-skin)" />
              <ellipse cx="101" cy="146" rx="7" ry="12" fill="url(#da-halloween-monster-hollow)" />
              <ellipse cx="146" cy="140" rx="6" ry="11" fill="url(#da-halloween-monster-hollow)" />
              <path className="da-halloween__monster-wrinkle" d={MONSTER_WRINKLES_PATH} />
              <path className="da-halloween__monster-vein" d={MONSTER_VEINS_PATH} />
              <path className="da-halloween__monster-light" d={MONSTER_CHEEK_LIGHT_PATH} />
              <path className="da-halloween__monster-fold" d={MONSTER_FOLDS_PATH} />
              <ellipse cx="109" cy="114" rx="12" ry="9" fill="url(#da-halloween-monster-socket)" />
              <ellipse cx="138.6" cy="113.4" rx="11" ry="7.6" fill="url(#da-halloween-monster-socket)" />
              <circle cx="109" cy="113.6" r="11" fill="url(#da-halloween-monster-halo)" />
              <g className="da-halloween__monster-blink">
                <ellipse className="da-halloween__monster-eye" cx="109" cy="113.6" rx="6.4" ry="4.6" fill="url(#da-halloween-monster-eye)" />
                <g className="da-halloween__monster-look">
                  <circle className="da-halloween__monster-pupil" cx="109.6" cy="114" r="1.4" />
                </g>
              </g>
              <path className="da-halloween__monster-eye da-halloween__monster-eye--sunken" d={MONSTER_SLIT_EYE_PATH} />
              <path className="da-halloween__monster-brow" d={MONSTER_BROWS_PATH} fill="url(#da-halloween-monster-skin)" />
              <path className="da-halloween__monster-light" d={MONSTER_BROW_LIGHT_PATH} />
              <path className="da-halloween__monster-nose" d={MONSTER_NOSE_PATH} fill="url(#da-halloween-monster-skin)" />
              <path className="da-halloween__monster-fold" d={MONSTER_NOSE_SHADOW_PATH} />
              <path className="da-halloween__monster-mouth" d={MONSTER_MOUTH_PATH} />
              <path className="da-halloween__monster-teeth" d={MONSTER_TEETH_PATH} />
              <path className="da-halloween__monster-lip" d={MONSTER_LIPS_PATH} />
              <path className="da-halloween__monster-rim" d={MONSTER_HEAD_PATH} stroke="url(#da-halloween-monster-rim)" />
              <path className="da-halloween__monster-hair" d={MONSTER_HAIR_PATH} />
            </g>
          </g>
          </g>
        </g>
        <g className="da-halloween__monster-hand da-halloween__monster-hand--left">
          <MonsterHandBack />
        </g>
        <g className="da-halloween__monster-hand da-halloween__monster-hand--right">
          <g transform={MONSTER_RIGHT_HAND}>
            <MonsterHandBack />
          </g>
        </g>
      </g>

      {/* The fingers hook over the edge in front of the panel, so they sit outside the edge clip. */}
      <g className="da-halloween__monster-hand da-halloween__monster-hand--left">
        <MonsterGrip side="left" />
      </g>
      <g className="da-halloween__monster-hand da-halloween__monster-hand--right">
        <g transform={MONSTER_RIGHT_HAND}>
          <MonsterGrip side="right" />
        </g>
      </g>
    </svg>
  );
}

/** The back of a hand above the edge: tendons and knuckles, lit at the rim. */
function MonsterHandBack() {
  return (
    <>
      <path d={MONSTER_HAND_PATH} fill="url(#da-halloween-monster-limb)" />
      <path className="da-halloween__monster-tendon" d={MONSTER_TENDONS_PATH} />
      <path className="da-halloween__monster-light" d={MONSTER_KNUCKLES_PATH} />
      <path className="da-halloween__monster-rim" d={MONSTER_HAND_PATH} stroke="url(#da-halloween-monster-rim)" />
    </>
  );
}

interface MonsterGripProps {
  side: "left" | "right";
}

/** Fingers fold down over the edge from the knuckle line, then tighten. */
function MonsterGrip({ side }: MonsterGripProps) {
  const style = {
    "--da-halloween-monster-knuckle": `${MONSTER_KNUCKLE_Y}px`,
  } as CSSProperties;
  return (
    <g className={`da-halloween__monster-grip da-halloween__monster-grip--${side}`} style={style}>
      <ellipse cx="78" cy="229" rx="24" ry="5" fill="url(#da-halloween-monster-grip)" />
      {MONSTER_FINGERS.map((finger, index) => (
        <path
          key={index}
          className="da-halloween__monster-finger"
          d={finger.d}
          strokeWidth={finger.width}
        />
      ))}
      <path className="da-halloween__monster-finger" d={MONSTER_THUMB_PATH} strokeWidth={4.2} />
      <path className="da-halloween__monster-nail" d={MONSTER_NAILS_PATH} />
      <path className="da-halloween__monster-wrinkle" d={MONSTER_NAIL_CRACKS_PATH} />
    </g>
  );
}
// ---------------------------------------------------------------------------
// Mummy reveal (contextual)
// ---------------------------------------------------------------------------
// Not part of the timed loop. When an active alert or a confirmed booking
// appears, or its class or text changes, a wrapped mummy hand drags strips of
// old linen across that panel; then the linen peels off and falls away.

/** Panels that get the reveal, best first: an active alert beats a booking. */
type MummyKind = "alert" | "booking";

const MUMMY_TARGETS: readonly { selector: string; kind: MummyKind }[] = [
  { selector: ".da-alert-panel--active", kind: "alert" },
  { selector: ".dr-booking--confirmed", kind: "booking" },
];
const MUMMY_DURATION_MS = 4200;
/** Panels smaller than this are skipped. */
const MUMMY_MIN_WIDTH = 40;
const MUMMY_MIN_HEIGHT = 30;

interface MummyBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface MummyPlay {
  /** Unique per play, so a restart always mounts fresh. */
  playId: number;
  /** The panel's box when the reveal started. The overlay follows it after. */
  box: MummyBox;
  /** The panel's computed border radius, so the overlay clips the same way. */
  radius: string;
  /** Which kind of panel it covers. A booking reveal hands over to the success bats. */
  kind: MummyKind;
}

interface MummyRevealState {
  play: MummyPlay | null;
  /** The overlay element, so panel moves are written to it directly. */
  overlayRef: RefObject<HTMLDivElement>;
  /** Called when the overlay's own timeline ends. */
  finish: (playId: number) => void;
}

/** The first target panel with a real box, alert panels first. */
function findMummyTarget(): { panel: Element; kind: MummyKind } | null {
  for (const { selector, kind } of MUMMY_TARGETS) {
    for (const panel of Array.from(document.querySelectorAll(selector))) {
      const rect = panel.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) return { panel, kind };
    }
  }
  return null;
}

/**
 * Watches the page for a target panel appearing or changing. One
 * MutationObserver funnels every change into at most one animation frame,
 * which compares the panel's class and text with the last ones seen, so
 * unrelated changes never replay it. While a reveal plays, scrolling,
 * resizing, and the panel's own size changes move the overlay, in that same
 * single frame. No timers.
 */
function useMummyReveal(
  enabled: boolean,
  layerRef: RefObject<HTMLDivElement>,
): MummyRevealState {
  const [play, setPlay] = useState<MummyPlay | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  // Outlives each run, so toggling reduced motion never replays the same panel.
  const signatureRef = useRef<string | null>(null);
  const playIdRef = useRef(0);
  const endRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (
      !enabled ||
      typeof window === "undefined" ||
      typeof document === "undefined" ||
      typeof MutationObserver === "undefined"
    ) {
      return undefined;
    }

    let frame: number | undefined;
    let checkDue = false;
    let moveDue = false;
    /** The panel being revealed, while a reveal plays. */
    let panel: Element | null = null;
    let sizeWatcher: ResizeObserver | null = null;

    const requestFrame = (needsCheck: boolean): void => {
      if (needsCheck) checkDue = true;
      else moveDue = true;
      if (frame === undefined) frame = window.requestAnimationFrame(onFrame);
    };
    const onMutation = (): void => requestFrame(true);
    const onMove = (): void => requestFrame(false);

    function follow(target: Element): void {
      if (panel === null) {
        window.addEventListener("scroll", onMove, { capture: true, passive: true });
        window.addEventListener("resize", onMove, { passive: true });
        sizeWatcher = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onMove);
      }
      if (panel !== target) {
        sizeWatcher?.disconnect();
        sizeWatcher?.observe(target);
      }
      panel = target;
    }

    function unfollow(): void {
      if (panel === null) return;
      window.removeEventListener("scroll", onMove, { capture: true });
      window.removeEventListener("resize", onMove);
      sizeWatcher?.disconnect();
      sizeWatcher = null;
      panel = null;
    }

    function stop(): void {
      unfollow();
      setPlay(null);
    }

    function check(): void {
      const found = findMummyTarget();
      if (found === null) {
        // Forget the last panel, so a later identical alert plays again.
        signatureRef.current = null;
        if (panel !== null) stop();
        return;
      }
      const target = found.panel;
      const signature = `${target.className}\n${target.textContent ?? ""}`;
      if (signature === signatureRef.current) {
        // Same content. React may have swapped the element; keep following it.
        if (panel !== null && panel !== target) {
          follow(target);
          moveDue = true;
        }
        return;
      }
      signatureRef.current = signature;
      const rect = target.getBoundingClientRect();
      const layer = layerRef.current;
      const hidden = layer !== null && window.getComputedStyle(layer).display === "none";
      if (rect.width < MUMMY_MIN_WIDTH || rect.height < MUMMY_MIN_HEIGHT || hidden) {
        // Too small, or the layer is hidden (print, more contrast, forced
        // colours), where the overlay could never finish its timeline.
        if (panel !== null) stop();
        return;
      }
      follow(target);
      playIdRef.current += 1;
      setPlay({
        playId: playIdRef.current,
        box: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        radius: window.getComputedStyle(target).borderRadius,
        kind: found.kind,
      });
    }

    function move(): void {
      const overlay = overlayRef.current;
      if (panel === null || overlay === null || !panel.isConnected) return;
      const rect = panel.getBoundingClientRect();
      overlay.style.left = `${rect.left}px`;
      overlay.style.top = `${rect.top}px`;
      overlay.style.width = `${rect.width}px`;
      overlay.style.height = `${rect.height}px`;
    }

    function onFrame(): void {
      frame = undefined;
      if (checkDue) {
        checkDue = false;
        check();
      }
      if (moveDue) {
        moveDue = false;
        move();
      }
    }

    const watcher = new MutationObserver(onMutation);
    watcher.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
      attributeFilter: ["class"],
    });
    endRef.current = stop;
    // A panel may already be on the page.
    requestFrame(true);

    return () => {
      watcher.disconnect();
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      unfollow();
      endRef.current = () => undefined;
      setPlay(null);
    };
  }, [enabled, layerRef]);

  const finish = useCallback((playId: number) => {
    if (playId === playIdRef.current) endRef.current();
  }, []);

  return { play: enabled ? play : null, overlayRef, finish };
}

// --- Mummy plan -------------------------------------------------------------
// Laid out once, in px, from the panel's size when the reveal starts. Strips
// cross the panel in overlapping rows, their tails lined up off the left
// edge. The hand holds the leading end of the middle strip; the other
// strips' ends trail a little behind it, so the bundle's front edge points
// at the hand, like cloth pulled by one corner.

/** Fixed wobbles, read in a repeating order, so every reveal looks the same. */
const MUMMY_WOBBLE_A = [0.18, -0.62, 0.95, -0.31, 0.47, -0.88, 0.06] as const;
const MUMMY_WOBBLE_B = [-0.4, 0.73, -0.15, 0.58, -0.97, 0.29, -0.66, 0.84, -0.08, 0.41, -0.53] as const;

/** A fixed wobble in -1..1 for step `i` of pattern `seed` (whole numbers, 0 or more). */
function mummyWobble(i: number, seed: number): number {
  const a = MUMMY_WOBBLE_A[(i + seed * 3) % MUMMY_WOBBLE_A.length] ?? 0;
  const b = MUMMY_WOBBLE_B[(i * 2 + seed * 5) % MUMMY_WOBBLE_B.length] ?? 0;
  return a * 0.6 + b * 0.4;
}

/** An even, fixed spread in 0..1: the fractional part of k times the golden ratio. */
function mummySpread(k: number): number {
  const value = k * 0.6180339887;
  return value - Math.floor(value);
}

/** Tilt of each row in degrees, before it is scaled to the panel. */
const MUMMY_TILTS = [-1.6, 1.2, -0.9, 1.8, -1.3, 0.8, -1.9] as const;

/** Grip point of the hand drawing (120 × 80 viewBox): the cloth's leading end. */
const MUMMY_HAND_GRIP: Point = [106, 40];

interface MummyStripPlan {
  /** Row index, top to bottom. */
  key: number;
  /** Box of the strip at rest, in overlay px, before its tilt. */
  left: number;
  top: number;
  length: number;
  thickness: number;
  tilt: number;
  /** Which linen gradient it uses, 0..2. */
  tone: number;
  /** The strip the hand holds. */
  main: boolean;
  /** Slant of a free leading end toward the hand: -1 above it, 1 below, 0 held. */
  lean: number;
  lagMs: number;
  peelDelayMs: number;
  peelMs: number;
  fallDelayMs: number;
  fallMs: number;
  spin: number;
  /** Where the end piece pivots as it falls, in px along the strip. */
  fallOrigin: number;
}

interface MummyHandPlan {
  /** Box in px within the held strip. */
  left: number;
  top: number;
  width: number;
  height: number;
}

interface MummyMote {
  left: number;
  top: number;
  size: number;
  delayMs: number;
  timeMs: number;
  dx: number;
  rise: number;
  fall: number;
  peak: number;
}

interface MummyPlan {
  /** In paint order: far layers first, the held strip last, on top. */
  strips: MummyStripPlan[];
  hand: MummyHandPlan;
  motes: MummyMote[];
  /** Drag, peel, and fall distances shared by every strip. */
  variables: Record<string, string>;
}
function planMummyReveal(width: number, height: number, durationMs: number): MummyPlan {
  const count = clampNumber(Math.round(height / 36), 3, 7);
  const spacing = height / count;
  const mainIndex = Math.floor((count - 1) / 2);
  // Tilts stay small enough that neighbouring rows still overlap at the
  // panel's left and right edges, so no gap opens in the cover.
  const tiltCap = (Math.atan((0.15 * spacing) / (width / 2)) * 180) / Math.PI;
  const tiltScale = Math.min(1, tiltCap / 1.9);

  const rows = Array.from({ length: count }, (_, index) => {
    const edge = index === 0 || index === count - 1;
    let center = spacing * (index + 0.5) + spacing * 0.05 * mummyWobble(index, 2);
    if (index === 0) center -= spacing * 0.22;
    if (index === count - 1) center += spacing * 0.22;
    return {
      index,
      center,
      thickness: spacing * (1.8 + 0.12 * mummyWobble(index, 1)) * (edge ? 1.15 : 1),
      tilt: (MUMMY_TILTS[index % MUMMY_TILTS.length] ?? 0) * tiltScale,
    };
  });
  const mainRow = rows[mainIndex] ?? {
    index: mainIndex,
    center: height / 2,
    thickness: spacing * 1.8,
    tilt: 0,
  };

  const handHeight = Math.min(Math.max(mainRow.thickness * 1.2, 46), 100, height * 0.92);
  const handWidth = handHeight * 1.5;
  const handScale = handHeight / 80;

  // Free leading ends trail the held one, more the further they are from it.
  const trail = rows.map((row) =>
    row.index === mainIndex
      ? 0
      : Math.min(0.42 * Math.abs(row.center - mainRow.center), 0.8 * row.thickness) +
        4 * Math.abs(mummyWobble(row.index, 3)),
  );
  /** Every strip's tail, off the left edge. */
  const tail = -(24 + width * 0.06);
  /** The held strip's leading end at rest: past the right edge, far enough
   *  that every trailing end is past it too. */
  const lead = width + 20 + width * 0.04 + Math.max(0, ...trail);
  /** What is left at the right edge when a strip stops peeling, then falls. */
  const endPiece = clampNumber(width * 0.11, 30, 60);
  const peelStop = width - endPiece - tail;

  // Peel order: the held strip, on top, first; then outward from it.
  const order = rows
    .map((row) => row.index)
    .sort((a, b) => Math.abs(a - mainIndex) - Math.abs(b - mainIndex) || a - b);
  const stagger = Math.min(0.11, 0.03 * (count - 1)) / Math.max(1, count - 1);
  const peelMs = 0.13 * durationMs;
  const fallMs = 0.11 * durationMs;

  const strips: MummyStripPlan[] = rows.map((row) => {
    const rank = order.indexOf(row.index);
    const peelDelayMs = (0.52 + stagger * rank) * durationMs;
    return {
      key: row.index,
      left: tail,
      top: row.center - row.thickness / 2,
      length: lead - (trail[row.index] ?? 0) - tail,
      thickness: row.thickness,
      tilt: row.tilt,
      tone: row.index === mainIndex ? 0 : 1 + (row.index % 2),
      main: row.index === mainIndex,
      lean: row.index === mainIndex ? 0 : row.index < mainIndex ? -1 : 1,
      lagMs: Math.abs(row.index - mainIndex) * 26,
      peelDelayMs,
      peelMs,
      fallDelayMs: peelDelayMs + peelMs,
      fallMs,
      spin: (rank % 2 === 0 ? 1 : -1) * (5 + 2 * Math.abs(mummyWobble(row.index, 4))),
      fallOrigin: peelStop + endPiece / 2,
    };
  });
  strips.sort(
    (a, b) => Math.abs(b.key - mainIndex) - Math.abs(a.key - mainIndex) || a.key - b.key,
  );

  // The held strip's leading end, as the hand drags it: in from the left
  // edge, two pulls with a re-grip between, out past the right edge.
  const enter = Math.max(handWidth * 0.8, 12);
  const firstPull = Math.max(width * 0.56, enter + 8);
  const regrip = Math.max(width * 0.61, firstPull + 4);
  const atEdge = Math.max(width, regrip + 4);
  const variables: Record<string, string> = {
    "--da-halloween-mummy-x0": px(-lead),
    "--da-halloween-mummy-x8": px(enter - lead),
    "--da-halloween-mummy-x18": px(firstPull - lead),
    "--da-halloween-mummy-x21": px(regrip - lead),
    "--da-halloween-mummy-x28": px(atEdge - lead),
    "--da-halloween-mummy-x33": "6px",
    // The peel starts 14px left of the panel, so the cloth's settle never
    // shows a gap at the left edge.
    "--da-halloween-mummy-p0": px(-tail - 14),
    "--da-halloween-mummy-p1": px(peelStop),
    "--da-halloween-mummy-drop": px(height * 0.55 + 18),
  };

  const hand: MummyHandPlan = {
    left: lead - tail - MUMMY_HAND_GRIP[0] * handScale,
    top: mainRow.thickness / 2 - MUMMY_HAND_GRIP[1] * handScale,
    width: handWidth,
    height: handHeight,
  };

  // Dust: a puff when the cloth lands, and another where the pieces fall.
  const motes: MummyMote[] = [];
  for (let k = 0; k < 7; k += 1) {
    motes.push({
      left: width * (0.08 + 0.84 * ((k + 0.5) / 7)) + 6 * mummyWobble(k, 5),
      top: height * (0.15 + 0.7 * mummySpread(k + 1)),
      size: 1.6 + 1.4 * mummySpread(k + 3),
      delayMs: (0.3 + 0.012 * k) * durationMs,
      timeMs: 0.26 * durationMs,
      dx: 5 * mummyWobble(k, 6),
      rise: 4 + 5 * mummySpread(k + 5),
      fall: 6 + 6 * mummySpread(k + 7),
      peak: 0.35 + 0.2 * mummySpread(k + 2),
    });
  }
  for (let k = 0; k < 5; k += 1) {
    motes.push({
      left: width - endPiece * (0.2 + 0.9 * mummySpread(k + 11)),
      top: height * (0.2 + 0.65 * mummySpread(k + 13)),
      size: 1.4 + 1.2 * mummySpread(k + 17),
      delayMs: (0.66 + 0.022 * k) * durationMs,
      timeMs: 0.17 * durationMs,
      dx: 4 * mummyWobble(k, 7),
      rise: 3 + 4 * mummySpread(k + 19),
      fall: 8 + 6 * mummySpread(k + 23),
      peak: 0.3 + 0.2 * mummySpread(k + 29),
    });
  }

  return { strips, hand, motes, variables };
}
// --- Mummy linen ------------------------------------------------------------
// Each strip is drawn in its own px: y = 0 is the top edge of the cloth and
// y = thickness the bottom. The edges wobble and bite like torn linen.

interface MummyStain {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  dark: boolean;
}

interface MummyStripArt {
  outline: string;
  /** Soft shadow band just below the cloth. */
  shadow: string;
  slubsLight: string;
  slubsDark: string;
  foldLight: string;
  foldDark: string;
  creases: string;
  fibers: string;
  stains: MummyStain[];
}

/** A soft path through jagged points: torn rather than cut. */
function mummySmooth(points: readonly Point[]): string {
  const first = points[0];
  if (first === undefined) return "";
  let d = moveTo(first);
  for (let i = 1; i < points.length - 1; i += 1) {
    const point = points[i];
    const next = points[i + 1];
    if (point === undefined || next === undefined) continue;
    d += `Q${round(point[0])} ${round(point[1])} ${round((point[0] + next[0]) / 2)} ${round(
      (point[1] + next[1]) / 2,
    )}`;
  }
  const last = points[points.length - 1];
  if (last !== undefined && points.length > 1) d += `L${round(last[0])} ${round(last[1])}`;
  return `${d}Z`;
}

/** Points along one torn edge from x = 0 to `end`; `inward` is +1 for the top. */
function mummyEdge(
  end: number,
  base: number,
  inward: number,
  fray: number,
  seed: number,
  gather: { from: number; depth: number } | null,
): Point[] {
  const points: Point[] = [];
  let x = 0;
  for (let k = 0; x < end; k += 1) {
    let depth = fray * (0.45 + 0.4 * mummyWobble(k, seed));
    if ((k + seed) % 11 === 4) depth += fray * 0.9; // a torn bite
    if (gather !== null && x > gather.from) {
      const f = (x - gather.from) / Math.max(1, end - gather.from);
      depth += gather.depth * f * f;
    }
    points.push([x, base + inward * depth]);
    x += 5.5 + 1.5 * mummyWobble(k, seed + 1);
  }
  return points;
}
/** A loose fibre leaving an edge point, curling slightly. */
function mummyFiber(x: number, y: number, outward: number, n: number, seed: number, reach: number): string {
  const length = reach * (0.4 + 0.6 * mummySpread(n + seed * 7));
  const angle = 0.7 * mummyWobble(n % 97, seed + 4);
  const ex = x + Math.sin(angle) * length;
  const ey = y + outward * Math.cos(angle) * length;
  return `M${round(x)} ${round(y)}Q${round(x + Math.sin(angle) * length * 0.2 + 0.8)} ${round(
    y + outward * length * 0.6,
  )} ${round(ex)} ${round(ey)}`;
}

function mummyStripArt(strip: MummyStripPlan, handWidth: number): MummyStripArt {
  const L = strip.length;
  const t = strip.thickness;
  const seed = strip.key + 1;
  const fray = clampNumber(t * 0.06, 1.2, 3.6);
  // The held end is gathered into the hand; free ends are cut on a slant
  // that points toward the hand.
  const gather = strip.main ? Math.min(t * 0.9, handWidth * 0.4) : 0;
  const slant = strip.main ? 0 : t * 0.35;
  const topEnd = L - (strip.lean < 0 ? slant : 0);
  const bottomEnd = L - (strip.lean > 0 ? slant : 0);
  const pinch = strip.main ? { from: L - gather, depth: t * 0.22 } : null;

  const top = mummyEdge(topEnd, 0, 1, fray, seed, pinch);
  const bottom = mummyEdge(bottomEnd, t, -1, fray, seed + 2, pinch);
  const topLast: Point = top[top.length - 1] ?? [topEnd, fray];
  const bottomLast: Point = bottom[bottom.length - 1] ?? [bottomEnd, t - fray];

  const leadEnd: Point[] = strip.main
    ? [
        [L, t * 0.24],
        [L + 2.6, t * 0.5],
        [L, t * 0.76],
      ]
    : [1, 2, 3, 4].map((step): Point => {
        const f = step / 5;
        return [
          topLast[0] + (bottomLast[0] - topLast[0]) * f + 1.4 * mummyWobble(step, seed + 5),
          topLast[1] + (bottomLast[1] - topLast[1]) * f,
        ];
      });
  const trailEnd: Point[] = [
    [0.4, t - fray * 0.5],
    [-0.8, t * 0.66],
    [0.6, t * 0.33],
  ];
  const outline = mummySmooth([...top, ...leadEnd, ...[...bottom].reverse(), ...trailEnd]);

  const shadowEnd = Math.min(topEnd, bottomEnd) - gather - 2;
  const shadow = `M0 ${round(t - fray - 1)}H${round(shadowEnd)}V${round(t + 5)}H0Z`;

  // Slubs: the odd thicker thread running along the weave.
  let slubsLight = "";
  let slubsDark = "";
  const slubCount = Math.max(4, Math.round(L / 38));
  for (let s = 0; s < slubCount; s += 1) {
    const x0 = mummySpread(s * 3 + seed) * Math.max(10, L - 70);
    const length = 18 + 46 * mummySpread(s * 5 + seed * 2);
    const y = t * (0.12 + 0.76 * mummySpread(s * 7 + seed * 3));
    const d = `M${round(x0)} ${round(y)}L${round(x0 + length)} ${round(y + 0.4 * mummyWobble(s, seed))}`;
    if (s % 2 === 0) slubsLight += d;
    else slubsDark += d;
  }

  // Long folds: a lit ridge with its shadow just below.
  let foldLight = "";
  let foldDark = "";
  for (let f = 0; f < 3; f += 1) {
    const y = t * (0.28 + 0.22 * f) + t * 0.05 * mummyWobble(f, seed + 2);
    const start = L * 0.3 * mummySpread(f + seed * 2);
    const end = Math.min(L - 4, start + L * (0.45 + 0.25 * mummySpread(f * 3 + seed)));
    const steps = Math.max(2, Math.round((end - start) / 60));
    const run = (end - start) / steps;
    let light = `M${round(start)} ${round(y)}`;
    let dark = `M${round(start)} ${round(y + 1.1)}`;
    for (let i = 1; i <= steps; i += 1) {
      const xe = start + run * i;
      const sag = 1.4 * mummyWobble(i + f * 3, seed);
      light += `Q${round(xe - run / 2)} ${round(y + sag)} ${round(xe)} ${round(y)}`;
      dark += `Q${round(xe - run / 2)} ${round(y + sag + 1.1)} ${round(xe)} ${round(y + 1.1)}`;
    }
    foldLight += light;
    foldDark += dark;
  }

  // Short creases, and tension near the leading end, pulled toward the hand.
  let creases = "";
  const creaseCount = Math.max(4, Math.round(L / 45));
  for (let c = 0; c < creaseCount; c += 1) {
    const cx = 8 + mummySpread(c * 2 + seed * 3) * (L - 16);
    const cy = t * (0.18 + 0.64 * mummySpread(c * 3 + seed));
    const half = (8 + 8 * mummySpread(c + seed * 5)) / 2;
    const angle = 0.45 * mummyWobble(c, seed + 3);
    const dx = Math.cos(angle) * half;
    const dy = Math.sin(angle) * half;
    creases += `M${round(cx - dx)} ${round(cy - dy)}Q${round(cx)} ${round(cy - dy - 1.2)} ${round(
      cx + dx,
    )} ${round(cy + dy)}`;
  }
  if (strip.main) {
    for (const [reach, row] of [
      [1.5, 0.16],
      [1.7, 0.5],
      [1.5, 0.84],
    ] as const) {
      creases += segment([L - gather * reach, t * row], [L - gather * 0.35, t * (0.5 + (row - 0.5) * 0.3)]);
    }
  } else {
    for (const row of [0.32, 0.62]) {
      creases += segment([L - t * 1.3, t * row], [L - t * 0.35, t * (row - 0.18 * strip.lean)]);
    }
  }

  // Loose fibres along both edges, and a few longer threads at a free end.
  let fibers = "";
  top.forEach((point, index) => {
    if (index % 3 === 1) fibers += mummyFiber(point[0], point[1] + 0.3, -1, index, seed, 6);
  });
  bottom.forEach((point, index) => {
    if (index % 3 === 2) fibers += mummyFiber(point[0], point[1] - 0.3, 1, index, seed + 1, 6);
  });
  if (!strip.main) {
    leadEnd.forEach((point, index) => {
      fibers += `M${round(point[0])} ${round(point[1])}q${round(4 + 3 * mummySpread(index + seed))} ${round(
        1.6 * mummyWobble(index, seed + 6),
      )} ${round(7 + 5 * mummySpread(index * 2 + seed))} ${round(2.4 * mummyWobble(index + 1, seed + 6))}`;
    });
  }

  const stains: MummyStain[] = [];
  const stainCount = 2 + (seed % 2);
  for (let s = 0; s < stainCount; s += 1) {
    stains.push({
      cx: L * (0.12 + 0.76 * mummySpread(s * 4 + seed * 3)),
      cy: t * (0.3 + 0.4 * mummySpread(s * 6 + seed)),
      rx: 10 + 20 * mummySpread(s + seed * 2),
      ry: t * (0.16 + 0.18 * mummySpread(s * 2 + seed)),
      dark: false,
    });
  }
  stains.push({
    cx: L * (0.2 + 0.6 * mummySpread(seed * 9)),
    cy: t * (0.35 + 0.3 * mummySpread(seed * 4)),
    rx: 3.5 + 3 * mummySpread(seed * 5),
    ry: 2.4 + 2 * mummySpread(seed * 6),
    dark: true,
  });

  return { outline, shadow, slubsLight, slubsDark, foldLight, foldDark, creases, fibers, stains };
}
// --- Mummy hand -------------------------------------------------------------
// A desiccated hand from above, in a 120 × 80 viewBox, reaching in from the
// left. The wrist and the back of the hand are bound in linen; the long bare
// fingers pinch the cloth's gathered end at (106, 40). Light from the top left.

/** The forearm stub under the wrist bindings, running off the left edge. */
const MUMMY_WRIST_PATH = "M-2 29C8 27 20 26 32 27.4L34.6 52.6C22 54.6 10 55.4 -2 54.4Z";

/** Turns of bandage round the wrist, each a slightly different tone. */
const MUMMY_WRAPS: readonly { d: string; tone: "a" | "b" | "c" }[] = [
  { d: "M0 28.4L9 27.6L6.6 54.8L-2 54.6Z", tone: "a" },
  { d: "M8 27.4L18.4 26.8L15.4 55.2L5.6 54.8Z", tone: "b" },
  { d: "M17 26.8L27.6 27L25 54.4L14.6 55.2Z", tone: "c" },
  { d: "M26 27.2L36.4 28.6L35 53.4L24 54.4Z", tone: "a" },
];
/** Shadow where each turn overlaps the next. */
const MUMMY_WRAP_EDGES_PATH = "M9 27.6L6.6 54.8M18.4 26.8L15.4 55.2M27.6 27L25 54.4M36.4 28.6L35 53.4";
const MUMMY_WRAP_FIBERS_PATH =
  "M3 28.2Q4 25.6 6.2 24.4M12.6 27.2Q13.6 24.6 15.8 23.6M22 26.8Q23.4 24.2 25.6 23.4" +
  "M31 27.6Q32.6 25.2 35 24.6M4.6 54.8Q5 57.6 3.6 60M14 55.4Q14.8 58 13.8 60.6M30 54Q31 56.6 30.4 59.2";
/** Two loose bandage tails hanging from under the wrist, frayed at the ends. */
const MUMMY_TAILS_PATH = "M12 54.6C11 60 8.4 65.6 4 70.6M22 54.2C22.6 60 21.4 64.6 18.6 69";
const MUMMY_TAIL_FIBERS_PATH =
  "M4 70.6Q2.4 73 2.6 75.6M4 70.6Q5.6 73 5.4 75.8M18.6 69Q17 71.4 17.6 73.8M18.6 69Q20.4 71 20.6 73.6";

/** Back of the hand, bare and shrunken between the bindings and the knuckles. */
const MUMMY_HAND_BACK_PATH =
  "M33 28.6C43 25.4 56 24.6 66 26.4C71 27.4 74.4 30.4 74.6 34.4L74.6 47.4" +
  "C74.4 51.6 71.4 54.4 66.4 55.2C55 57 43 56.4 34 53Z";
/** One more turn across the back of the hand, its torn end lying loose. */
const MUMMY_HAND_WRAP_PATH = "M33.6 28.6C38 27 43 26 47.6 25.6L52.6 55.8C47 56 41 55.4 34.6 53.6Z";
const MUMMY_HAND_WRAP_END_PATH = "M47.6 25.6C52 27.4 55.4 30.6 57 35.4C54.6 33.8 51.6 32.8 48.8 32.6Z";
/** Taut tendons to each knuckle, and the hollows between them. */
const MUMMY_TENDONS_PATH = "M53 32L70.4 29.8M53.6 38L71.6 36.8M53.6 44.4L71.4 43.6M53 50.2L69.4 50.4";
const MUMMY_TENDON_HOLLOWS_PATH = "M53.4 35L71 33.4M53.6 41.2L71.6 40.2M53.4 47.4L70.6 47.2";
const MUMMY_SKIN_CRACKS_PATH = "M58 30.6l2.2 1.4M62.6 47.6l1.8-1.6M56.4 41.4l2.4.2M64.6 33.4l1.6 1.8";
/** Warm light along the top edge of the hand. */
const MUMMY_HAND_LIGHT_PATH = "M34 28.4C44 25.4 56 24.8 66 26.4C70 27.2 72.6 28.4 74 30";

/** The thumb, pressing the cloth up from below, and its nail. */
const MUMMY_THUMB_PATH =
  "M44 50C54 56 70 58.5 84 56.6C90 55.8 94 53.6 94.4 51C94.6 49 92.6 48 90 48.4" +
  "C80 50 64 50 50 46.6Z";
const MUMMY_THUMBNAIL_PATH = "M88.6 49.6C90.6 49 92.8 49.4 93.6 50.6C92.4 51.8 90 52.2 88.4 51.6Z";

/** The cloth's end gathered in the fist, its folds running to the grip. */
const MUMMY_BUNCH_PATH =
  "M76 30C86 28.4 96 29.4 104 32.6C109 34.6 111.6 38 110.6 42.6C109.4 47 104 50 96 51.4" +
  "C88 52.6 80 52.4 76 51Z";
const MUMMY_BUNCH_FOLDS_PATH = "M80 33C90 34 99 36 107 39M80 41C90 41 99 40.6 108 40.4M80 48.6C90 47.6 99 45 107 42";
/** A frayed tuft poking out past the fingertips. */
const MUMMY_TUFT_PATH =
  "M110.4 37.6Q114 36 116.6 34.4M110.8 40Q115 40.4 118.4 39.6M110.4 42.4Q114.4 44 117 46.6" +
  "M109.6 44.6Q112.6 47.4 114 50.4";

/** Knuckles: centre and radii. */
const MUMMY_KNUCKLES: readonly (readonly [number, number, number, number])[] = [
  [72, 30, 3.4, 2.8],
  [73.2, 36.8, 3.6, 3],
  [73, 43.8, 3.4, 2.9],
  [70.8, 50.4, 3, 2.5],
];

interface MummyFingerSpec {
  /** Knuckle, middle joint, last joint, and tip. */
  joints: readonly [Point, Point, Point, Point];
  /** Stroke widths of the three bones. */
  widths: readonly [number, number, number];
}

/** Long fingers, index to little, curling down over the gathered cloth. */
const MUMMY_FINGERS: readonly MummyFingerSpec[] = [
  { joints: [[74, 30], [87, 28.2], [97.6, 29.6], [104.4, 33.4]], widths: [5.6, 4.8, 4] },
  { joints: [[75.4, 36.8], [89.6, 35.8], [100.6, 37.6], [107.8, 40.8]], widths: [6, 5, 4.2] },
  { joints: [[75.2, 43.8], [88.8, 44.6], [98.8, 46.8], [104.8, 49.6]], widths: [5.6, 4.6, 3.9] },
  { joints: [[72.6, 50.4], [83.4, 52.2], [91.4, 54.2], [96.4, 56.6]], widths: [4.6, 3.9, 3.3] },
];
// --- Mummy parts ------------------------------------------------------------

/** Gradients and the weave, shared by every strip, roll, and the hand. */
function MummyDefs() {
  return (
    <svg className="da-halloween__mummy-defs" width="0" height="0" focusable="false">
      <defs>
        <linearGradient id="da-halloween-mummy-linen-0" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="da-halloween__mummy-stop--light" />
          <stop offset="0.45" className="da-halloween__mummy-stop--linen" />
          <stop offset="1" className="da-halloween__mummy-stop--worn" />
        </linearGradient>
        <linearGradient id="da-halloween-mummy-linen-1" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="da-halloween__mummy-stop--pale" />
          <stop offset="0.5" className="da-halloween__mummy-stop--aged" />
          <stop offset="1" className="da-halloween__mummy-stop--deep" />
        </linearGradient>
        <linearGradient id="da-halloween-mummy-linen-2" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="da-halloween__mummy-stop--linen" />
          <stop offset="0.5" className="da-halloween__mummy-stop--dusk" />
          <stop offset="1" className="da-halloween__mummy-stop--dark" />
        </linearGradient>
        <pattern id="da-halloween-mummy-weave" width="3" height="3" patternUnits="userSpaceOnUse">
          <rect className="da-halloween__mummy-weft" width="3" height="1.1" />
          <rect className="da-halloween__mummy-warp" width="1.1" height="3" />
        </pattern>
        <linearGradient id="da-halloween-mummy-shade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="da-halloween__mummy-stop--shadow" />
          <stop offset="1" className="da-halloween__mummy-stop--shadow da-halloween__mummy-stop--fade" />
        </linearGradient>
        <radialGradient id="da-halloween-mummy-stain">
          <stop offset="0" className="da-halloween__mummy-stop--stain" />
          <stop offset="1" className="da-halloween__mummy-stop--stain da-halloween__mummy-stop--fade" />
        </radialGradient>
        <radialGradient id="da-halloween-mummy-stain-dark">
          <stop offset="0" className="da-halloween__mummy-stop--stain-dark" />
          <stop offset="1" className="da-halloween__mummy-stop--stain-dark da-halloween__mummy-stop--fade" />
        </radialGradient>
        <linearGradient id="da-halloween-mummy-roll" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" className="da-halloween__mummy-stop--deep" />
          <stop offset="0.22" className="da-halloween__mummy-stop--linen" />
          <stop offset="0.55" className="da-halloween__mummy-stop--light" />
          <stop offset="0.8" className="da-halloween__mummy-stop--aged" />
          <stop offset="1" className="da-halloween__mummy-stop--dark" />
        </linearGradient>
        <linearGradient id="da-halloween-mummy-roll-shadow" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" className="da-halloween__mummy-stop--shadow" />
          <stop offset="1" className="da-halloween__mummy-stop--shadow da-halloween__mummy-stop--fade" />
        </linearGradient>
        <radialGradient id="da-halloween-mummy-skin" cx="0.38" cy="0.3" r="0.8">
          <stop offset="0" className="da-halloween__mummy-stop--skin-lit" />
          <stop offset="0.55" className="da-halloween__mummy-stop--skin" />
          <stop offset="1" className="da-halloween__mummy-stop--skin-deep" />
        </radialGradient>
        <radialGradient id="da-halloween-mummy-hand-shadow">
          <stop offset="0" className="da-halloween__mummy-stop--shadow" />
          <stop offset="1" className="da-halloween__mummy-stop--shadow da-halloween__mummy-stop--fade" />
        </radialGradient>
      </defs>
    </svg>
  );
}

/** Two creases across a finger joint, square to the bone. */
function mummyJointLines(joint: Point, toward: Point, width: number): string {
  const dx = toward[0] - joint[0];
  const dy = toward[1] - joint[1];
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  const half = width * 0.42;
  let d = "";
  for (const shift of [0, -1.1]) {
    const cx = joint[0] + ux * shift;
    const cy = joint[1] + uy * shift;
    d += `M${round(cx - uy * half)} ${round(cy + ux * half)}Q${round(cx + ux * 0.9)} ${round(
      cy + uy * 0.9,
    )} ${round(cx + uy * half)} ${round(cy - ux * half)}`;
  }
  return d;
}

interface MummyFingerProps {
  finger: MummyFingerSpec;
}

/** Three bones with knobby joints, a shaded underside, and a cracked nail. */
function MummyFinger({ finger }: MummyFingerProps) {
  const [knuckle, middle, last, tip] = finger.joints;
  const [w0, w1, w2] = finger.widths;
  const dx = tip[0] - last[0];
  const dy = tip[1] - last[1];
  const length = Math.hypot(dx, dy) || 1;
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  const nail = pointAt(last, tip, 0.74);
  const nx = -dy / length;
  const ny = dx / length;
  const half = w2 * 0.36;
  const crackFrom = pointAt(last, tip, 0.64);
  const crackTo = pointAt(last, tip, 0.86);
  const lift = (point: Point, width: number): Point => [point[0], point[1] - width * 0.28];

  return (
    <g>
      <g className="da-halloween__mummy-finger-shade" transform="translate(0 0.7)">
        <path d={segment(knuckle, middle)} strokeWidth={w0 + 1.4} />
        <path d={segment(middle, last)} strokeWidth={w1 + 1.4} />
        <path d={segment(last, tip)} strokeWidth={w2 + 1.4} />
      </g>
      <g className="da-halloween__mummy-finger">
        <path d={segment(knuckle, middle)} strokeWidth={w0} />
        <path d={segment(middle, last)} strokeWidth={w1} />
        <path d={segment(last, tip)} strokeWidth={w2} />
      </g>
      <path
        className="da-halloween__mummy-finger-light"
        d={segment(lift(pointAt(knuckle, middle, 0.15), w0), lift(pointAt(middle, last, 0.75), w1))}
      />
      <path
        className="da-halloween__mummy-crack"
        d={mummyJointLines(middle, last, w1) + mummyJointLines(last, tip, w2)}
      />
      <ellipse
        className="da-halloween__mummy-nail"
        cx={round(nail[0])}
        cy={round(nail[1])}
        rx={round(length * 0.34)}
        ry={round(half)}
        transform={`rotate(${round(angle)} ${round(nail[0])} ${round(nail[1])})`}
      />
      <path
        className="da-halloween__mummy-nail-crack"
        d={`M${round(crackFrom[0] + nx * half * 0.5)} ${round(crackFrom[1] + ny * half * 0.5)}L${round(
          crackTo[0] - nx * half * 0.6,
        )} ${round(crackTo[1] - ny * half * 0.6)}`}
      />
    </g>
  );
}
interface MummyHandProps {
  plan: MummyHandPlan;
}

/** The hand rides the held strip's leading end; CSS adds its effort and exit. */
function MummyHand({ plan }: MummyHandProps) {
  const style = {
    left: px(plan.left),
    top: px(plan.top),
    width: px(plan.width),
    height: px(plan.height),
    // It strains and lets go about the wrist.
    transformOrigin: `${round(plan.width * 0.2)}px 50%`,
  } as CSSProperties;

  return (
    <div className="da-halloween__mummy-hand" style={style}>
      <svg className="da-halloween__mummy-svg" viewBox="0 0 120 80" focusable="false">
        <ellipse cx="66" cy="47" rx="48" ry="16" fill="url(#da-halloween-mummy-hand-shadow)" />
        <path d={MUMMY_WRIST_PATH} fill="url(#da-halloween-mummy-skin)" />
        <path className="da-halloween__mummy-tail" d={MUMMY_TAILS_PATH} />
        <path className="da-halloween__mummy-fiber" d={MUMMY_TAIL_FIBERS_PATH} />
        {MUMMY_WRAPS.map((wrap, index) => (
          <path
            key={index}
            className={`da-halloween__mummy-wrap da-halloween__mummy-wrap--${wrap.tone}`}
            d={wrap.d}
          />
        ))}
        <path className="da-halloween__mummy-wrap-edge" d={MUMMY_WRAP_EDGES_PATH} />
        <path className="da-halloween__mummy-fiber" d={MUMMY_WRAP_FIBERS_PATH} />
        <path d={MUMMY_THUMB_PATH} fill="url(#da-halloween-mummy-skin)" />
        <path className="da-halloween__mummy-nail" d={MUMMY_THUMBNAIL_PATH} />
        <path d={MUMMY_BUNCH_PATH} fill="url(#da-halloween-mummy-linen-0)" />
        <path className="da-halloween__mummy-crease" d={MUMMY_BUNCH_FOLDS_PATH} />
        <path className="da-halloween__mummy-fiber" d={MUMMY_TUFT_PATH} />
        <path d={MUMMY_HAND_BACK_PATH} fill="url(#da-halloween-mummy-skin)" />
        <path className="da-halloween__mummy-tendon" d={MUMMY_TENDONS_PATH} />
        <path className="da-halloween__mummy-hollow" d={MUMMY_TENDON_HOLLOWS_PATH} />
        <path className="da-halloween__mummy-crack" d={MUMMY_SKIN_CRACKS_PATH} />
        <ellipse className="da-halloween__mummy-spot" cx="60.6" cy="34.6" rx="1.4" ry="1" />
        <ellipse className="da-halloween__mummy-spot" cx="65" cy="45.4" rx="1.1" ry="0.8" />
        {MUMMY_FINGERS.map((finger, index) => (
          <MummyFinger key={index} finger={finger} />
        ))}
        {MUMMY_KNUCKLES.map(([cx, cy, rx, ry], index) => (
          <ellipse
            key={index}
            className="da-halloween__mummy-knuckle"
            cx={cx}
            cy={cy}
            rx={rx}
            ry={ry}
            fill="url(#da-halloween-mummy-skin)"
          />
        ))}
        <path className="da-halloween__mummy-wrap da-halloween__mummy-wrap--b" d={MUMMY_HAND_WRAP_PATH} />
        <path className="da-halloween__mummy-wrap da-halloween__mummy-wrap--c" d={MUMMY_HAND_WRAP_END_PATH} />
        <path className="da-halloween__mummy-light" d={MUMMY_HAND_LIGHT_PATH} />
      </svg>
    </div>
  );
}

interface MummyRollProps {
  width: number;
  height: number;
  seed: number;
}

/**
 * The rolled lip at the peel line: a cylinder of linen with its wound layers
 * and frayed ends. It lifts off the panel, so it shades the cloth ahead of it
 * and the panel just below it.
 */
function MummyRoll({ width, height, seed }: MummyRollProps) {
  let layers = "";
  for (let i = 1; i <= 3; i += 1) {
    const x = width * (0.2 + 0.2 * i) + 0.6 * mummyWobble(i, seed);
    layers += `M${round(x)} 1.5Q${round(x - width * 0.12)} ${round(height / 2)} ${round(x)} ${round(
      height - 1.5,
    )}`;
  }
  let fibers = "";
  for (let i = 0; i < 4; i += 1) {
    const x = width * (0.15 + 0.22 * i);
    fibers +=
      mummyFiber(x, 0.8, -1, i, seed + 8, 4) + mummyFiber(x + 1, height - 0.8, 1, i + 4, seed + 9, 4);
  }

  return (
    <svg
      className="da-halloween__mummy-svg"
      viewBox={`0 0 ${round(width)} ${round(height)}`}
      focusable="false"
    >
      <rect
        x={round(width * 0.55)}
        width={round(width * 1.4)}
        height={round(height)}
        fill="url(#da-halloween-mummy-roll-shadow)"
      />
      <ellipse
        cx={round(width * 0.6)}
        cy={round(height + 2.6)}
        rx={round(width * 0.7)}
        ry="3"
        fill="url(#da-halloween-mummy-hand-shadow)"
      />
      <rect
        width={round(width)}
        height={round(height)}
        rx={round(width * 0.45)}
        fill="url(#da-halloween-mummy-roll)"
      />
      <path className="da-halloween__mummy-roll-layer" d={layers} />
      <ellipse className="da-halloween__mummy-roll-end" cx={round(width / 2)} cy="2.2" rx={round(width * 0.38)} ry="1.4" />
      <ellipse
        className="da-halloween__mummy-roll-end"
        cx={round(width / 2)}
        cy={round(height - 2.2)}
        rx={round(width * 0.38)}
        ry="1.4"
      />
      <path className="da-halloween__mummy-fiber" d={fibers} />
    </svg>
  );
}
/** Room round a strip's cloth for its fibres and shadow, in px. */
const MUMMY_STRIP_PAD = 8;

interface MummyStripProps {
  strip: MummyStripPlan;
  /** Set on the held strip only. */
  hand: MummyHandPlan | null;
}

/**
 * One strip, nested so each move has one job:
 *   strip   its place and tilt (static)
 *   drop    the end piece falling away
 *   drag    pulled in by the hand and settling
 *   window  its left edge sweeps right, hiding the cloth it passes: the peel
 *   cloth   moves back by the same amount, so the linen itself stays still
 *   curl    the rolled lip riding the peel line
 */
function MummyStrip({ strip, hand }: MummyStripProps) {
  const art = useMemo(() => mummyStripArt(strip, hand?.width ?? 0), [strip, hand]);
  const t = strip.thickness;
  const pad = MUMMY_STRIP_PAD;
  const curlWidth = Math.max(10, t * 0.34);
  const clipId = `da-halloween-mummy-clip-${strip.key}`;
  const style = {
    left: px(strip.left),
    top: px(strip.top),
    width: px(strip.length),
    height: px(t),
    transform: `rotate(${round(strip.tilt)}deg)`,
    "--da-halloween-mummy-lag": `${round(strip.lagMs)}ms`,
    "--da-halloween-mummy-peel-delay": `${round(strip.peelDelayMs)}ms`,
    "--da-halloween-mummy-peel-time": `${round(strip.peelMs)}ms`,
    "--da-halloween-mummy-fall-delay": `${round(strip.fallDelayMs)}ms`,
    "--da-halloween-mummy-fall-time": `${round(strip.fallMs)}ms`,
    "--da-halloween-mummy-spin": `${round(strip.spin)}deg`,
    "--da-halloween-mummy-fall-origin": `${round(strip.fallOrigin)}px 50%`,
  } as CSSProperties;

  return (
    <div className="da-halloween__mummy-strip" style={style}>
      <div className="da-halloween__mummy-drop">
        <div className="da-halloween__mummy-drag">
          <div className="da-halloween__mummy-window" style={{ top: px(-pad), height: px(t + pad * 2) }}>
            <div className="da-halloween__mummy-cloth">
              <svg
                className="da-halloween__mummy-svg"
                viewBox={`0 ${-pad} ${round(strip.length)} ${round(t + pad * 2)}`}
                preserveAspectRatio="none"
                focusable="false"
              >
                <defs>
                  <clipPath id={clipId}>
                    <path d={art.outline} />
                  </clipPath>
                </defs>
                <path d={art.shadow} fill="url(#da-halloween-mummy-shade)" />
                <path d={art.outline} fill={`url(#da-halloween-mummy-linen-${strip.tone})`} />
                <g clipPath={`url(#${clipId})`}>
                  <path className="da-halloween__mummy-weave" d={art.outline} fill="url(#da-halloween-mummy-weave)" />
                  {art.stains.map((stain, index) => (
                    <ellipse
                      key={index}
                      cx={round(stain.cx)}
                      cy={round(stain.cy)}
                      rx={round(stain.rx)}
                      ry={round(stain.ry)}
                      fill={stain.dark ? "url(#da-halloween-mummy-stain-dark)" : "url(#da-halloween-mummy-stain)"}
                    />
                  ))}
                  <path className="da-halloween__mummy-slub" d={art.slubsLight} />
                  <path className="da-halloween__mummy-slub da-halloween__mummy-slub--dark" d={art.slubsDark} />
                  <path className="da-halloween__mummy-fold" d={art.foldLight} />
                  <path className="da-halloween__mummy-fold da-halloween__mummy-fold--dark" d={art.foldDark} />
                  <path className="da-halloween__mummy-crease" d={art.creases} />
                </g>
                <path className="da-halloween__mummy-edge" d={art.outline} />
                <path className="da-halloween__mummy-fiber" d={art.fibers} />
              </svg>
            </div>
          </div>
          <div
            className="da-halloween__mummy-curl"
            style={{ top: px(-2), width: px(curlWidth), height: px(t + 4) }}
          >
            <div className="da-halloween__mummy-roll">
              <MummyRoll width={curlWidth} height={t + 4} seed={strip.key + 1} />
            </div>
          </div>
          {hand !== null && <MummyHand plan={hand} />}
        </div>
      </div>
    </div>
  );
}

interface MummyRevealOverlayProps {
  play: MummyPlay;
  overlayRef: RefObject<HTMLDivElement>;
  onDone: (playId: number) => void;
}

/**
 * The overlay, clipped to the panel's box and corners. Laid out once from
 * the panel's size; after that the hook only moves and resizes the box. It
 * reports back when its own presence timeline ends, and is then removed.
 */
function MummyRevealOverlay({ play, overlayRef, onDone }: MummyRevealOverlayProps) {
  const plan = useMemo(
    () => planMummyReveal(play.box.width, play.box.height, MUMMY_DURATION_MS),
    [play.box.width, play.box.height],
  );
  const style = {
    left: px(play.box.left),
    top: px(play.box.top),
    width: px(play.box.width),
    height: px(play.box.height),
    borderRadius: play.radius,
    "--da-halloween-duration": `${MUMMY_DURATION_MS}ms`,
    ...plan.variables,
  } as CSSProperties;

  return (
    <div
      ref={overlayRef}
      className="da-halloween__mummy"
      style={style}
      onAnimationEnd={(event) => {
        if (
          event.target === event.currentTarget &&
          event.animationName === "da-halloween-mummy-presence"
        ) {
          onDone(play.playId);
        }
      }}
    >
      <MummyDefs />
      {plan.strips.map((strip) => (
        <MummyStrip key={strip.key} strip={strip} hand={strip.main ? plan.hand : null} />
      ))}
      {plan.motes.map((mote, index) => (
        <span
          key={index}
          className="da-halloween__mummy-dust"
          style={
            {
              left: px(mote.left),
              top: px(mote.top),
              width: px(mote.size),
              height: px(mote.size),
              "--da-halloween-mummy-dust-delay": `${round(mote.delayMs)}ms`,
              "--da-halloween-mummy-dust-time": `${round(mote.timeMs)}ms`,
              "--da-halloween-mummy-dust-dx": px(mote.dx),
              "--da-halloween-mummy-dust-rise": px(mote.rise),
              "--da-halloween-mummy-dust-fall": px(mote.fall),
              "--da-halloween-mummy-dust-peak": String(round(mote.peak)),
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}
// ---------------------------------------------------------------------------
// Success bats (contextual)
// ---------------------------------------------------------------------------
// Not part of the timed loop. When a booking's mummy reveal ends, a short
// burst of small bats and warm glints lifts off the confirmed booking panel.
// HalloweenLayer starts it from the reveal's onDone; nothing else does.

const SUCCESS_TARGET = ".dr-booking--confirmed";
const SUCCESS_DURATION_MS = 1800;
/** Panels smaller than this get no burst. */
const SUCCESS_MIN_WIDTH = 80;
const SUCCESS_MIN_HEIGHT = 60;

interface SuccessPlay {
  /** Unique per burst, so a new one always mounts fresh. */
  playId: number;
  /** The panel's box when the burst started. Measured once; not followed. */
  box: MummyBox;
  /** The panel's computed border radius, for the rim pulse. */
  radius: string;
  /** Fewer, smaller bats and sparks on narrow screens. */
  compact: boolean;
}

/**
 * Measures the confirmed booking panel once, for the burst. Null if it is
 * missing, smaller than 80 × 60, or entirely outside the window.
 */
function measureSuccessPanel(): Omit<SuccessPlay, "playId"> | null {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  const panel = document.querySelector(SUCCESS_TARGET);
  if (panel === null) return null;
  const rect = panel.getBoundingClientRect();
  if (rect.width < SUCCESS_MIN_WIDTH || rect.height < SUCCESS_MIN_HEIGHT) return null;
  if (
    rect.bottom <= 0 ||
    rect.right <= 0 ||
    rect.top >= window.innerHeight ||
    rect.left >= window.innerWidth
  ) {
    return null;
  }
  return {
    box: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    radius: window.getComputedStyle(panel).borderRadius,
    compact: window.innerWidth <= 600,
  };
}

interface SuccessBatSpec {
  /** Start: share of the panel's width, and px from its top edge. */
  anchor: Point;
  /** Width in px on wide screens. */
  size: number;
  /** Three waypoints in px from the start: the burst, the arc, the exit. */
  path: readonly [Point, Point, Point];
  /** Bank at each waypoint, in degrees, following the arc. */
  turn: readonly [number, number, number];
  /** Start and length, as shares of the whole burst. */
  delay: number;
  time: number;
  /** One wing stroke, up or down, in ms. */
  flapMs: number;
}

/**
 * Fixed flights, lead bat first. All start on the panel's top edge or top
 * corners and fly outward and up, so none crosses the booking text.
 * Narrow screens use the first twenty-five.
 */
const SUCCESS_BATS: readonly SuccessBatSpec[] = [
  { anchor: [0.5, -6], size: 64, path: [[18, -60], [60, -150], [120, -250]], turn: [-6, 4, 12], delay: 0.08, time: 0.7, flapMs: 150 },
  { anchor: [0, 8], size: 46, path: [[-36, -40], [-90, -110], [-150, -190]], turn: [-18, -10, -4], delay: 0.11, time: 0.66, flapMs: 135 },
  { anchor: [1, 6], size: 50, path: [[40, -36], [100, -100], [170, -170]], turn: [16, 8, 4], delay: 0.14, time: 0.7, flapMs: 140 },
  { anchor: [0.24, -4], size: 34, path: [[-20, -50], [-60, -120], [-80, -210]], turn: [-10, -16, -6], delay: 0.17, time: 0.68, flapMs: 120 },
  { anchor: [0.76, -4], size: 38, path: [[24, -46], [70, -118], [96, -200]], turn: [10, 18, 6], delay: 0.2, time: 0.72, flapMs: 125 },
  { anchor: [0.62, -8], size: 28, path: [[-8, -40], [-30, -100], [-10, -180]], turn: [-4, -12, 2], delay: 0.23, time: 0.7, flapMs: 110 },
  { anchor: [0.12, 2], size: 40, path: [[-30, -44], [-74, -108], [-110, -184]], turn: [-14, -8, -2], delay: 0.1, time: 0.67, flapMs: 130 },
  { anchor: [0.88, 2], size: 42, path: [[30, -44], [78, -106], [118, -178]], turn: [14, 8, 2], delay: 0.12, time: 0.69, flapMs: 132 },
  { anchor: [0.38, -5], size: 30, path: [[-14, -54], [-48, -128], [-58, -218]], turn: [-8, -14, -4], delay: 0.15, time: 0.71, flapMs: 115 },
  { anchor: [0.62, -5], size: 32, path: [[14, -52], [50, -124], [62, -210]], turn: [8, 14, 4], delay: 0.16, time: 0.7, flapMs: 118 },
  { anchor: [0.06, 10], size: 26, path: [[-44, -32], [-104, -82], [-166, -142]], turn: [-22, -14, -6], delay: 0.18, time: 0.64, flapMs: 105 },
  { anchor: [0.94, 10], size: 28, path: [[44, -32], [108, -80], [174, -138]], turn: [22, 14, 6], delay: 0.19, time: 0.66, flapMs: 108 },
  { anchor: [0.18, -3], size: 24, path: [[-20, -46], [-52, -112], [-70, -196]], turn: [-10, -18, -8], delay: 0.21, time: 0.69, flapMs: 100 },
  { anchor: [0.82, -3], size: 26, path: [[20, -46], [54, -110], [74, -192]], turn: [10, 18, 8], delay: 0.22, time: 0.7, flapMs: 102 },
  { anchor: [0.44, 0], size: 22, path: [[-8, -56], [-24, -136], [-32, -224]], turn: [-4, -10, -2], delay: 0.24, time: 0.72, flapMs: 95 },
  { anchor: [0.56, 0], size: 24, path: [[8, -56], [26, -134], [36, -220]], turn: [4, 10, 2], delay: 0.25, time: 0.71, flapMs: 98 },
  { anchor: [0.3, 6], size: 20, path: [[-12, -40], [-36, -96], [-48, -168]], turn: [-6, -12, -4], delay: 0.27, time: 0.66, flapMs: 90 },
  { anchor: [0.7, 6], size: 22, path: [[12, -40], [38, -94], [52, -164]], turn: [6, 12, 4], delay: 0.28, time: 0.68, flapMs: 92 },
  { anchor: [0.08, -8], size: 30, path: [[-16, -58], [-42, -142], [-52, -232]], turn: [-4, -10, -2], delay: 0.29, time: 0.67, flapMs: 88 },
  { anchor: [0.92, -8], size: 32, path: [[16, -58], [44, -140], [56, -228]], turn: [4, 10, 2], delay: 0.3, time: 0.66, flapMs: 90 },
  { anchor: [0.2, 12], size: 18, path: [[-50, -30], [-118, -72], [-188, -120]], turn: [-24, -16, -8], delay: 0.31, time: 0.62, flapMs: 80 },
  { anchor: [0.8, 12], size: 20, path: [[50, -30], [122, -70], [194, -116]], turn: [24, 16, 8], delay: 0.32, time: 0.63, flapMs: 82 },
  { anchor: [0.34, 4], size: 20, path: [[-22, -36], [-64, -90], [-96, -156]], turn: [-12, -16, -6], delay: 0.33, time: 0.64, flapMs: 84 },
  { anchor: [0.66, 4], size: 22, path: [[22, -36], [66, -88], [100, -152]], turn: [12, 16, 6], delay: 0.34, time: 0.65, flapMs: 86 },
  { anchor: [0.48, -10], size: 26, path: [[0, -64], [8, -152], [12, -244]], turn: [0, -6, 0], delay: 0.3, time: 0.7, flapMs: 92 },
  { anchor: [0.52, -10], size: 24, path: [[0, -60], [-8, -148], [-14, -238]], turn: [0, 6, 0], delay: 0.31, time: 0.69, flapMs: 90 },
  { anchor: [0.14, 6], size: 18, path: [[-18, -42], [-48, -100], [-64, -174]], turn: [-8, -14, -4], delay: 0.35, time: 0.61, flapMs: 78 },
  { anchor: [0.86, 6], size: 20, path: [[18, -42], [50, -98], [68, -170]], turn: [8, 14, 4], delay: 0.36, time: 0.62, flapMs: 80 },
  { anchor: [0.4, 10], size: 16, path: [[-10, -34], [-30, -80], [-40, -138]], turn: [-6, -10, -2], delay: 0.35, time: 0.6, flapMs: 74 },
  { anchor: [0.6, 10], size: 18, path: [[10, -34], [32, -78], [44, -134]], turn: [6, 10, 2], delay: 0.36, time: 0.61, flapMs: 76 },
];

interface SuccessSparkSpec {
  /** Start: shares of the panel's width and height. */
  anchor: Point;
  /** "glint" is a fine four-point flash; "ember" a dot with a short trail. */
  shape: "glint" | "ember";
  tone: "amber" | "gold" | "violet";
  /** Size in px on wide screens. */
  size: number;
  /** Where it ends, in px from the start. */
  travel: Point;
  delay: number;
  time: number;
}

/** Fixed sparks along the top edge and upper sides. Narrow screens use the first ten. */
const SUCCESS_SPARKS: readonly SuccessSparkSpec[] = [
  { anchor: [0.08, 0], shape: "glint", tone: "gold", size: 5, travel: [-26, -54], delay: 0.02, time: 0.34 },
  { anchor: [0.5, 0], shape: "ember", tone: "amber", size: 3, travel: [4, -78], delay: 0.04, time: 0.38 },
  { anchor: [0.92, 0], shape: "glint", tone: "amber", size: 4, travel: [30, -50], delay: 0.06, time: 0.34 },
  { anchor: [0.3, 0], shape: "ember", tone: "gold", size: 2.5, travel: [-14, -66], delay: 0.08, time: 0.36 },
  { anchor: [0.7, 0], shape: "glint", tone: "violet", size: 3.5, travel: [16, -62], delay: 0.1, time: 0.36 },
  { anchor: [0, 0.18], shape: "ember", tone: "amber", size: 3, travel: [-48, -30], delay: 0.12, time: 0.34 },
  { anchor: [1, 0.14], shape: "ember", tone: "gold", size: 3, travel: [50, -34], delay: 0.14, time: 0.36 },
  { anchor: [0.42, 0], shape: "glint", tone: "gold", size: 3, travel: [-6, -88], delay: 0.16, time: 0.4 },
  { anchor: [0.58, 0], shape: "ember", tone: "violet", size: 2, travel: [10, -84], delay: 0.18, time: 0.38 },
  { anchor: [0.16, 0], shape: "ember", tone: "amber", size: 2.5, travel: [-34, -72], delay: 0.2, time: 0.4 },
  { anchor: [0.84, 0], shape: "glint", tone: "gold", size: 3.5, travel: [36, -70], delay: 0.22, time: 0.4 },
  { anchor: [0.36, 0], shape: "ember", tone: "gold", size: 2, travel: [-18, -96], delay: 0.24, time: 0.42 },
  { anchor: [0.64, 0], shape: "glint", tone: "amber", size: 2.5, travel: [22, -92], delay: 0.26, time: 0.42 },
  { anchor: [0.5, 0], shape: "glint", tone: "violet", size: 3, travel: [-2, -110], delay: 0.28, time: 0.42 },
];
// --- Success parts ----------------------------------------------------------

/** Shared gradients: smoky membrane, violet-black body, pale-to-amber rim. */
function SuccessDefs() {
  return (
    <svg className="da-halloween__success-defs" width="0" height="0" focusable="false">
      <defs>
        {/* Wing tip to body: smoke, then the darker inner shadow by the body. */}
        <linearGradient id="da-halloween-success-membrane" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" className="da-halloween__success-stop--smoke" />
          <stop offset="0.65" className="da-halloween__success-stop--violet" />
          <stop offset="1" className="da-halloween__success-stop--deep" />
        </linearGradient>
        <radialGradient id="da-halloween-success-body" cx="0.5" cy="0.3" r="0.7">
          <stop offset="0" className="da-halloween__success-stop--violet" />
          <stop offset="1" className="da-halloween__success-stop--deep" />
        </radialGradient>
        <linearGradient id="da-halloween-success-rim" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="da-halloween__success-stop--pale" />
          <stop offset="0.35" className="da-halloween__success-stop--amber" />
          <stop offset="0.6" className="da-halloween__success-stop--amber da-halloween__success-stop--fade" />
        </linearGradient>
      </defs>
    </svg>
  );
}

interface SuccessWingProps {
  mirrored: boolean;
}

/** The ambient bat's wing shape, in the burst's colours, hinged at the shoulder. */
function SuccessWing({ mirrored }: SuccessWingProps) {
  const style = {
    "--da-halloween-success-wing-turn": mirrored ? "-1" : "1",
  } as CSSProperties;
  return (
    <g className="da-halloween__success-wing" style={style}>
      <g transform={mirrored ? "matrix(-1 0 0 1 100 0)" : undefined}>
        <path
          className="da-halloween__success-membrane"
          d={BAT_WING_PATH}
          fill="url(#da-halloween-success-membrane)"
          stroke="url(#da-halloween-success-rim)"
        />
        <path className="da-halloween__success-vein" d={BAT_VEINS_PATH} />
      </g>
    </g>
  );
}

interface SuccessPartProps<Spec> {
  spec: Spec;
  box: MummyBox;
  compact: boolean;
}

/** One bat on its fixed flight, starting at the panel's top edge. */
function SuccessBat({ spec, box, compact }: SuccessPartProps<SuccessBatSpec>) {
  const size = spec.size * (compact ? 0.8 : 1);
  const reach = compact ? 0.75 : 1;
  const [first, second, third] = spec.path;
  const style = {
    left: px(box.left + spec.anchor[0] * box.width - size / 2),
    top: px(box.top + spec.anchor[1] - size * 0.2),
    width: px(size),
    "--da-halloween-success-x1": px(first[0] * reach),
    "--da-halloween-success-y1": px(first[1] * reach),
    "--da-halloween-success-x2": px(second[0] * reach),
    "--da-halloween-success-y2": px(second[1] * reach),
    "--da-halloween-success-x3": px(third[0] * reach),
    "--da-halloween-success-y3": px(third[1] * reach),
    "--da-halloween-success-r1": `${spec.turn[0]}deg`,
    "--da-halloween-success-r2": `${spec.turn[1]}deg`,
    "--da-halloween-success-r3": `${spec.turn[2]}deg`,
    "--da-halloween-success-delay": `${round(spec.delay * SUCCESS_DURATION_MS)}ms`,
    "--da-halloween-success-time": `${round(spec.time * SUCCESS_DURATION_MS)}ms`,
    "--da-halloween-success-flap": `${spec.flapMs}ms`,
  } as CSSProperties;

  return (
    <div className="da-halloween__success-bat" style={style}>
      <svg className="da-halloween__success-bat-svg" viewBox="0 0 100 40" focusable="false">
        <SuccessWing mirrored={false} />
        <SuccessWing mirrored />
        <path
          className="da-halloween__success-body"
          d={BAT_BODY_PATH}
          fill="url(#da-halloween-success-body)"
          stroke="url(#da-halloween-success-rim)"
        />
      </svg>
    </div>
  );
}

/** One glint or ember, rising from the panel's edge and fading fast. */
function SuccessSpark({ spec, box, compact }: SuccessPartProps<SuccessSparkSpec>) {
  const reach = compact ? 0.75 : 1;
  const dx = spec.travel[0] * reach;
  const dy = spec.travel[1] * reach;
  const style = {
    left: px(box.left + spec.anchor[0] * box.width),
    top: px(box.top + spec.anchor[1] * box.height),
    "--da-halloween-success-size": px(spec.size * (compact ? 0.85 : 1)),
    "--da-halloween-success-dx": px(dx),
    "--da-halloween-success-dy": px(dy),
    // An ember's trail points back along its path.
    "--da-halloween-success-angle": `${round((Math.atan2(dy, dx) * 180) / Math.PI)}deg`,
    "--da-halloween-success-delay": `${round(spec.delay * SUCCESS_DURATION_MS)}ms`,
    "--da-halloween-success-time": `${round(spec.time * SUCCESS_DURATION_MS)}ms`,
  } as CSSProperties;

  return (
    <span
      className={`da-halloween__success-spark da-halloween__success-spark--${spec.shape} da-halloween__success-spark--${spec.tone}`}
      style={style}
    >
      {spec.shape === "ember" && (
        <span className="da-halloween__success-ember">
          <span className="da-halloween__success-trail" />
        </span>
      )}
    </span>
  );
}

interface SuccessBatsProps {
  play: SuccessPlay;
  onDone: (playId: number) => void;
}

/**
 * The burst: a faint rim pulse on the panel, then glints and bats lifting
 * off its top edge. A full-window layer, not clipped to the panel, so the
 * bats can fly out of it. It reports back when its own presence timeline
 * ends, and is then removed.
 */
function SuccessBats({ play, onDone }: SuccessBatsProps) {
  const bats = play.compact ? SUCCESS_BATS.slice(0, 25) : SUCCESS_BATS;
  const sparks = play.compact ? SUCCESS_SPARKS.slice(0, 10) : SUCCESS_SPARKS;
  const style = {
    "--da-halloween-duration": `${SUCCESS_DURATION_MS}ms`,
  } as CSSProperties;
  const pulseStyle = {
    left: px(play.box.left),
    top: px(play.box.top),
    width: px(play.box.width),
    height: px(play.box.height),
    borderRadius: play.radius,
  } as CSSProperties;

  return (
    <div
      className="da-halloween__success"
      style={style}
      onAnimationEnd={(event) => {
        if (
          event.target === event.currentTarget &&
          event.animationName === "da-halloween-success-presence"
        ) {
          onDone(play.playId);
        }
      }}
    >
      <SuccessDefs />
      <div className="da-halloween__success-pulse" style={pulseStyle} />
      {sparks.map((spec, index) => (
        <SuccessSpark key={index} spec={spec} box={play.box} compact={play.compact} />
      ))}
      {bats.map((spec, index) => (
        <SuccessBat key={index} spec={spec} box={play.box} compact={play.compact} />
      ))}
    </div>
  );
}
// ---------------------------------------------------------------------------
// Error tombstone (contextual)
// ---------------------------------------------------------------------------
// Not part of the timed loop. When a live voice error appears or changes, a
// hollow stone frame rises round the red text, cracks, and crumbles to dust.
// The message is the epitaph: nothing ever covers, moves, or fades it.

/** The inline voice-error spans, in order. */
const ERROR_TARGETS = [".dr-live-error", ".sl-live-error"] as const;
const ERROR_TOMBSTONE_DURATION_MS = 2200;
/** Text boxes smaller than this are skipped. */
const ERROR_MIN_WIDTH = 40;
const ERROR_MIN_HEIGHT = 12;
/** Room round the text for the frame, in px. */
const ERROR_PAD_X = 7;
const ERROR_PAD_Y = 6;
/** How close the frame may come to the window's edges, in px. */
const ERROR_EDGE = 4;
/**
 * Rise of the arched top, in px. Matches the vertical border radius in
 * halloween.css. Low enough that the border and its 1px inner shadow stay
 * inside the 6px top padding where the arch curves down over the text's
 * top corners.
 */
const ERROR_ARCH_RISE = 4.5;

interface ErrorPlay {
  /** Unique per play, so a restart always mounts fresh. */
  playId: number;
  /** The padded frame box when the play started. The overlay follows it after. */
  box: MummyBox;
  /** Fewer dust motes on narrow screens. */
  compact: boolean;
}

interface ErrorTombstoneState {
  play: ErrorPlay | null;
  /** The overlay element, so the frame's moves are written to it directly. */
  overlayRef: RefObject<HTMLDivElement>;
  /** Called when the overlay's own timeline ends. */
  finish: (playId: number) => void;
}

function findErrorTarget(): Element | null {
  for (const selector of ERROR_TARGETS) {
    const target = document.querySelector(selector);
    if (target !== null) return target;
  }
  return null;
}

/** The box of the text itself, not the whole flex span, or the span if empty. */
function errorTextRect(target: Element): DOMRect {
  try {
    const range = document.createRange();
    range.selectNodeContents(target);
    const rect = range.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return rect;
  } catch {
    // Fall back to the element below.
  }
  return target.getBoundingClientRect();
}

/**
 * The text box padded for the frame. While the text is fully on screen the
 * frame is kept 4px inside the window. Once the text starts to leave it (the
 * page scrolls mid-play), the frame stays on the text instead and is cut off
 * with it, rather than detaching and sticking to the window's edge.
 */
function errorFrameBox(text: DOMRect): MummyBox {
  const width = text.width + ERROR_PAD_X * 2;
  const height = text.height + ERROR_PAD_Y * 2;
  const left = text.left - ERROR_PAD_X;
  const top = text.top - ERROR_PAD_Y;
  const onScreen =
    text.left >= 0 &&
    text.top >= 0 &&
    text.right <= window.innerWidth &&
    text.bottom <= window.innerHeight;
  if (!onScreen) return { left, top, width, height };
  return {
    left: clampNumber(left, ERROR_EDGE, Math.max(ERROR_EDGE, window.innerWidth - ERROR_EDGE - width)),
    top: clampNumber(top, ERROR_EDGE, Math.max(ERROR_EDGE, window.innerHeight - ERROR_EDGE - height)),
    width,
    height,
  };
}

/**
 * The frame box for a new play, or null to skip: no text, a text box under
 * 40 × 12, or text entirely outside the window.
 */
function measureErrorFrame(target: Element): MummyBox | null {
  if ((target.textContent ?? "").trim() === "") return null;
  const text = errorTextRect(target);
  if (text.width < ERROR_MIN_WIDTH || text.height < ERROR_MIN_HEIGHT) return null;
  if (
    text.bottom <= 0 ||
    text.right <= 0 ||
    text.top >= window.innerHeight ||
    text.left >= window.innerWidth
  ) {
    return null;
  }
  return errorFrameBox(text);
}
/**
 * Watches the page for a live voice error appearing or changing, the same
 * way as useMummyReveal: one MutationObserver funnels every change into at
 * most one animation frame, which compares the error's class and text with
 * the last ones seen. While a tombstone plays, scrolling, resizing, and the
 * error's own size changes move the frame, in that same single frame. No
 * timers.
 */
function useErrorTombstone(
  enabled: boolean,
  layerRef: RefObject<HTMLDivElement>,
): ErrorTombstoneState {
  const [play, setPlay] = useState<ErrorPlay | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  // Outlives each run, so toggling reduced motion never replays the same error.
  const signatureRef = useRef<string | null>(null);
  const playIdRef = useRef(0);
  const endRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (
      !enabled ||
      typeof window === "undefined" ||
      typeof document === "undefined" ||
      typeof MutationObserver === "undefined"
    ) {
      return undefined;
    }

    let frame: number | undefined;
    let checkDue = false;
    let moveDue = false;
    /** The error being framed, while a tombstone plays. */
    let target: Element | null = null;
    let sizeWatcher: ResizeObserver | null = null;

    const requestFrame = (needsCheck: boolean): void => {
      if (needsCheck) checkDue = true;
      else moveDue = true;
      if (frame === undefined) frame = window.requestAnimationFrame(onFrame);
    };
    const onMutation = (): void => requestFrame(true);
    const onMove = (): void => requestFrame(false);

    function follow(next: Element): void {
      if (target === null) {
        window.addEventListener("scroll", onMove, { capture: true, passive: true });
        window.addEventListener("resize", onMove, { passive: true });
        sizeWatcher = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onMove);
      }
      if (target !== next) {
        sizeWatcher?.disconnect();
        sizeWatcher?.observe(next);
      }
      target = next;
    }

    function unfollow(): void {
      if (target === null) return;
      window.removeEventListener("scroll", onMove, { capture: true });
      window.removeEventListener("resize", onMove);
      sizeWatcher?.disconnect();
      sizeWatcher = null;
      target = null;
    }

    function stop(): void {
      unfollow();
      setPlay(null);
    }

    function check(): void {
      const found = findErrorTarget();
      if (found === null) {
        // The error is gone: forget it, and take the frame down at once.
        signatureRef.current = null;
        if (target !== null) stop();
        return;
      }
      const signature = `${found.className}\n${found.textContent ?? ""}`;
      if (signature === signatureRef.current) {
        // Same error. React may have swapped the element; keep following it.
        if (target !== null && target !== found) {
          follow(found);
          moveDue = true;
        }
        return;
      }
      signatureRef.current = signature;
      const layer = layerRef.current;
      const hidden = layer !== null && window.getComputedStyle(layer).display === "none";
      // Hidden layer (print, more contrast, forced colours), no text, a tiny
      // text box, or text off screen: no tombstone, and any old one goes.
      const box = hidden ? null : measureErrorFrame(found);
      if (box === null) {
        if (target !== null) stop();
        return;
      }
      follow(found);
      playIdRef.current += 1;
      setPlay({ playId: playIdRef.current, box, compact: window.innerWidth <= 600 });
    }

    function move(): void {
      const overlay = overlayRef.current;
      if (target === null || overlay === null || !target.isConnected) return;
      const box = errorFrameBox(errorTextRect(target));
      overlay.style.left = `${box.left}px`;
      overlay.style.top = `${box.top}px`;
      overlay.style.width = `${box.width}px`;
      overlay.style.height = `${box.height}px`;
    }

    function onFrame(): void {
      frame = undefined;
      if (checkDue) {
        checkDue = false;
        check();
      }
      if (moveDue) {
        moveDue = false;
        move();
      }
    }

    const watcher = new MutationObserver(onMutation);
    watcher.observe(document.body, { childList: true, subtree: true, characterData: true });
    endRef.current = stop;
    // An error may already be on the page.
    requestFrame(true);

    return () => {
      watcher.disconnect();
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      unfollow();
      endRef.current = () => undefined;
      setPlay(null);
    };
  }, [enabled, layerRef]);

  const finish = useCallback((playId: number) => {
    if (playId === playIdRef.current) endRef.current();
  }, []);

  return { play: enabled ? play : null, overlayRef, finish };
}
// --- Tombstone crack, chips, and dust ---------------------------------------
// The crack is planned in px so it stays out of the text: along the top arch
// (above the text, inside the 6px top padding) to the top-right corner, then
// down the right edge (inside the 7px right padding). Spurs only branch
// outward, out of the frame. The points are then written as shares of the
// frame, for the 0..100 viewBox.

/** Height of the arched top border above its lowest point, at x. */
function errorArchY(x: number, width: number): number {
  const rx = width * 0.48;
  const reach = x < rx ? (rx - x) / rx : x > width - rx ? (x - (width - rx)) / rx : 0;
  return ERROR_ARCH_RISE * (1 - Math.sqrt(Math.max(0, 1 - reach * reach)));
}

/** Small fixed jogs, so the fracture runs crooked rather than straight. */
const ERROR_CRACK_JOG = [0.4, -0.5, 0.7, -0.2, 0.55, -0.65, 0.25, -0.4, 0.6, -0.3] as const;

interface ErrorCrackPlan {
  /** Paths in the 0..100 viewBox. */
  main: string;
  spurs: string;
  /**
   * Dash lengths that cover each path whether the browser dashes in screen
   * px (non-scaling stroke) or in viewBox units, so the line is hidden at the
   * start and whole at the end either way.
   */
  mainDash: number;
  spurDash: number;
}

function planErrorCrack(width: number, height: number): ErrorCrackPlan {
  const jog = (i: number): number => ERROR_CRACK_JOG[i % ERROR_CRACK_JOG.length] ?? 0;
  const points: Point[] = [];
  // Along the stone of the arch, from 60% across to the top-right corner.
  const across = 7;
  for (let i = 0; i <= across; i += 1) {
    const x = width * 0.6 + (width - 3 - width * 0.6) * (i / across);
    const arch = errorArchY(x, width);
    // Capped 1.2px above the text box, so even the flare's glow stays off it.
    const y = clampNumber(arch + 0.75 + jog(i), Math.max(0.3, arch - 0.4), Math.min(arch + 2, ERROR_PAD_Y - 1.2));
    points.push([x, y]);
  }
  // Then down the right edge, inside the right padding.
  const down = Math.max(2, Math.round((height - 13) / 6));
  for (let i = 1; i <= down; i += 1) {
    const y = ERROR_PAD_Y + ((height - 7 - ERROR_PAD_Y) * i) / down;
    const x = clampNumber(width - 1.6 + jog(i + 3) * 0.9, width - ERROR_PAD_X + 2, width - 0.4);
    points.push([x, y]);
  }
  // Short spurs, only outward: up out of the arch, or right out of the edge.
  const spurs: [Point, Point][] = [];
  for (const index of [2, 5]) {
    const from = points[index];
    if (from !== undefined) spurs.push([from, [from[0] + 2.4, from[1] - 3.8]]);
  }
  for (const index of [across + 1, points.length - 2]) {
    const from = points[index];
    if (from !== undefined && index > across) spurs.push([from, [from[0] + 3.6, from[1] + 1.8]]);
  }

  const share = (point: Point): string =>
    `${round((point[0] / width) * 100)} ${round((point[1] / height) * 100)}`;
  const lengthOf = (pairs: readonly [Point, Point][], sx: number, sy: number): number =>
    pairs.reduce((sum, [a, b]) => sum + Math.hypot((b[0] - a[0]) * sx, (b[1] - a[1]) * sy), 0);
  const runs: [Point, Point][] = [];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (a !== undefined && b !== undefined) runs.push([a, b]);
  }
  const ux = 100 / width;
  const uy = 100 / height;

  return {
    main: points.map((point, index) => `${index === 0 ? "M" : "L"}${share(point)}`).join(""),
    spurs: spurs.map(([a, b]) => `M${share(a)}L${share(b)}`).join(""),
    mainDash: Math.max(lengthOf(runs, 1, 1), lengthOf(runs, ux, uy)) * 1.05 + 2,
    spurDash: Math.max(lengthOf(spurs, 1, 1), lengthOf(spurs, ux, uy)) * 1.05 + 1,
  };
}

interface ErrorBitSpec {
  /** Start: share of the frame's width plus px, then share of its height plus px. */
  at: readonly [number, number, number, number];
  size: number;
  /** Where it ends, in px from the start. */
  travel: Point;
  spin: number;
  /** Start and length, as shares of the whole run. */
  delay: number;
  time: number;
}

/**
 * Five fixed chips. Each starts on the frame's right edge or below its base
 * and falls outward or down, so none crosses the text. The first is the
 * notched piece at the top-right corner, which breaks off first.
 */
const ERROR_CHIPS: readonly ErrorBitSpec[] = [
  { at: [1, -4.5, 0, 3.5], size: 4, travel: [9, 30], spin: 14, delay: 0.56, time: 0.3 },
  { at: [1, 0.5, 0.35, 0], size: 3, travel: [7, 24], spin: -10, delay: 0.62, time: 0.26 },
  { at: [1, 0.5, 0.72, 0], size: 2.5, travel: [6, 20], spin: 8, delay: 0.64, time: 0.24 },
  { at: [1, -3, 1, 0.5], size: 5, travel: [4, 28], spin: -6, delay: 0.62, time: 0.26 },
  { at: [0.22, 0, 1, 0.5], size: 3.5, travel: [-5, 22], spin: 9, delay: 0.66, time: 0.22 },
];

/**
 * Ten fixed dust motes: three gather under the message before the frame
 * rises; the rest shake loose from the base and right edge as it falls.
 * Narrow screens use the first eight.
 */
const ERROR_DUST: readonly ErrorBitSpec[] = [
  { at: [0.3, 0, 1, 3], size: 1.6, travel: [3, -3], spin: 0, delay: 0, time: 0.26 },
  { at: [0.52, 0, 1, 4], size: 1.3, travel: [-1, -2.5], spin: 0, delay: 0.02, time: 0.24 },
  { at: [0.74, 0, 1, 3], size: 1.5, travel: [-3, -3], spin: 0, delay: 0.04, time: 0.24 },
  { at: [1, 1, 0.25, 0], size: 1.4, travel: [5, 22], spin: 0, delay: 0.62, time: 0.34 },
  { at: [0.86, 0, 1, 1], size: 1.8, travel: [3, 26], spin: 0, delay: 0.63, time: 0.33 },
  { at: [0.38, 0, 1, 1], size: 1.5, travel: [-2, 18], spin: 0, delay: 0.65, time: 0.32 },
  { at: [1, 1, 0.6, 0], size: 1.2, travel: [7, 16], spin: 0, delay: 0.66, time: 0.3 },
  { at: [0.6, 0, 1, 1], size: 1.6, travel: [1, 30], spin: 0, delay: 0.68, time: 0.31 },
  { at: [0.12, 0, 1, 1], size: 1.3, travel: [-3, 14], spin: 0, delay: 0.7, time: 0.29 },
  { at: [1, 1, 0.88, 0], size: 1.4, travel: [6, 20], spin: 0, delay: 0.72, time: 0.27 },
];
// --- Tombstone parts --------------------------------------------------------

/** Place and timing for one chip or dust mote, in px within the frame box. */
function errorBitStyle(spec: ErrorBitSpec, box: MummyBox): CSSProperties {
  const [shareX, offsetX, shareY, offsetY] = spec.at;
  return {
    left: px(shareX * box.width + offsetX - spec.size / 2),
    top: px(shareY * box.height + offsetY - spec.size / 2),
    width: px(spec.size),
    height: px(spec.size),
    "--da-halloween-error-dx": px(spec.travel[0]),
    "--da-halloween-error-dy": px(spec.travel[1]),
    "--da-halloween-error-spin": `${spec.spin}deg`,
    "--da-halloween-error-delay": `${round(spec.delay * ERROR_TOMBSTONE_DURATION_MS)}ms`,
    "--da-halloween-error-time": `${round(spec.time * ERROR_TOMBSTONE_DURATION_MS)}ms`,
  } as CSSProperties;
}

interface ErrorTombstoneProps {
  play: ErrorPlay;
  overlayRef: RefObject<HTMLDivElement>;
  onDone: (playId: number) => void;
}

/**
 * A hollow stone frame round the error text. Nested so each move has one
 * job:
 *   stone   settles, shivers as it cracks, then drops and fades
 *   rise    its top edge sweeps up, revealing the frame from the base
 *   inner   moves back by the same amount, so the stone itself stays put
 *   body    the frame, notch, plinth, and crack, on the padded text box
 * Chips and dust fall from the frame's edges, outside the text. The overlay
 * reports back when its own presence timeline ends, and is then removed.
 */
function ErrorTombstone({ play, overlayRef, onDone }: ErrorTombstoneProps) {
  const crack = useMemo(
    () => planErrorCrack(play.box.width, play.box.height),
    [play.box.width, play.box.height],
  );
  const dust = play.compact ? ERROR_DUST.slice(0, 8) : ERROR_DUST;
  const style = {
    left: px(play.box.left),
    top: px(play.box.top),
    width: px(play.box.width),
    height: px(play.box.height),
    "--da-halloween-duration": `${ERROR_TOMBSTONE_DURATION_MS}ms`,
    "--da-halloween-error-crack": String(round(crack.mainDash)),
    "--da-halloween-error-spur": String(round(crack.spurDash)),
  } as CSSProperties;

  return (
    <div
      ref={overlayRef}
      className="da-halloween__error"
      style={style}
      onAnimationEnd={(event) => {
        if (
          event.target === event.currentTarget &&
          event.animationName === "da-halloween-error-presence"
        ) {
          onDone(play.playId);
        }
      }}
    >
      <div className="da-halloween__error-ground" />
      <div className="da-halloween__error-stone">
        <div className="da-halloween__error-rise">
          <div className="da-halloween__error-inner">
            <div className="da-halloween__error-body">
              <div className="da-halloween__error-frame" />
              <div className="da-halloween__error-notch" />
              <div className="da-halloween__error-plinth" />
              <svg
                className="da-halloween__error-crack"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                focusable="false"
              >
                <path className="da-halloween__error-crack-glow" d={crack.main} />
                <path className="da-halloween__error-crack-line" d={crack.main} />
                <path className="da-halloween__error-crack-core" d={crack.main} />
                <path className="da-halloween__error-crack-spur" d={crack.spurs} />
              </svg>
            </div>
          </div>
        </div>
      </div>
      {ERROR_CHIPS.map((spec, index) => (
        <span key={index} className="da-halloween__error-chip" style={errorBitStyle(spec, play.box)} />
      ))}
      {dust.map((spec, index) => (
        <span key={index} className="da-halloween__error-dust" style={errorBitStyle(spec, play.box)} />
      ))}
    </div>
  );
}