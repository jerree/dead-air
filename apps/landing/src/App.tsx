// ---------------------------------------------------------------------------
// Dead Air landing page
//
// The public front door: one shared engine, two consoles. Static content only:
// no state, no network, no telephony. Every app link comes from the env
// variables below, with localhost fallbacks for local development.
// ---------------------------------------------------------------------------

declare global {
  interface ImportMetaEnv {
    readonly VITE_DEADRINGER_URL?: string;
    readonly VITE_SALTLINE_URL?: string;
  }
}

const DEADRINGER_URL =
  import.meta.env.VITE_DEADRINGER_URL ?? "http://localhost:5173";
const SALTLINE_URL =
  import.meta.env.VITE_SALTLINE_URL ?? "http://localhost:5174";

// ---------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------

interface AppEntry {
  id: "dr" | "sl";
  channel: string;
  name: string;
  description: string;
  points: readonly string[];
  href: string;
  cta: string;
}

const APPS: readonly AppEntry[] = [
  {
    id: "dr",
    channel: "CH 01 / Reception",
    name: "DeadRinger",
    description: "Answers, books, and alerts the owner.",
    points: [
      "Books a job from one sentence",
      "Reads it back before confirming",
      "Flags risky calls and alerts the owner",
    ],
    href: DEADRINGER_URL,
    cta: "Open DeadRinger",
  },
  {
    id: "sl",
    channel: "CH 02 / Guardian",
    name: "Saltline",
    description: "Watches the call, scores the risk, alerts the family.",
    points: [
      "Scores the whole call, not one line",
      "Warns on medium and high risk",
      "Sends the evidence to a trusted contact",
    ],
    href: SALTLINE_URL,
    cta: "Open Saltline",
  },
];

const LAYERS = [
  { name: "Engine", detail: "Deterministic call logic" },
  { name: "Voice", detail: "Browser speech layer" },
  { name: "UI", detail: "Shared console system" },
] as const;

// ---------------------------------------------------------------------------
// Glyphs (inline SVG, decorative)
// ---------------------------------------------------------------------------

/** A short burst of signal that runs flat: dead air. */
function SignalGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M3 12h3l2-5 3 10 2.5-7.5L15 12"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M15 12h6"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        opacity="0.45"
      />
    </svg>
  );
}

function ArrowRight() {
  return (
    <svg className="lp-arrow" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2.75 8h10.5M9 3.75 13.25 8 9 12.25"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ArrowUp() {
  return (
    <svg
      className="lp-arrow lp-arrow--up"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M8 13.25V2.75M3.75 7 8 2.75 12.25 7"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CheckGlyph() {
  return (
    <svg className="lp-stamp__icon" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path
        d="M2.5 6.25 5 8.75l4.5-5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

function Header() {
  return (
    <header className="lp-header">
      <div className="lp-wrap lp-header__inner">
        <div className="lp-brand">
          <span className="lp-brand__mark" aria-hidden="true">
            <SignalGlyph />
          </span>
          <span className="lp-brand__words">
            <span className="lp-brand__name">Dead Air</span>
            <span className="lp-brand__tag">One engine. Two apps.</span>
          </span>
        </div>

        <div className="lp-header__end">
          <nav className="lp-nav" aria-label="Apps">
            <a className="lp-nav__link lp-ch-dr" href={DEADRINGER_URL} target="_blank" rel="noopener noreferrer">
              DeadRinger
            </a>
            <a className="lp-nav__link lp-ch-sl" href={SALTLINE_URL} target="_blank" rel="noopener noreferrer">
              Saltline
            </a>
          </nav>
          <span className="lp-status">
            <span className="lp-status__dot" aria-hidden="true" />
            Live demo
          </span>
        </div>
      </div>
    </header>
  );
}

// ---------------------------------------------------------------------------
// Hero
// ---------------------------------------------------------------------------

/** Two console cards drawn in CSS, tapped into one shared rail. */
function ConsolePreview() {
  return (
    <div className="lp-preview">
      <div className="lp-preview__rail">
        <span className="lp-preview__label">Shared engine</span>
      </div>

      <div className="lp-console lp-console--dr lp-ch-dr">
        <span className="lp-console__tap" />
        <div className="lp-console__head">
          <span className="lp-console__chan">CH 01 / Reception</span>
          <span className="lp-console__status">Live</span>
        </div>
        <div className="lp-console__body">
          <div className="lp-console__row">
            <span className="lp-console__label">Line 01 · Caller</span>
            <p className="lp-console__quote">
              This is Alice. I need a leaking tap fixed tomorrow.
            </p>
          </div>
          <div className="lp-console__row">
            <div className="lp-console__line">
              <span className="lp-console__label">Booking</span>
              <span className="lp-stamp lp-stamp--ok">
                <CheckGlyph />
                Confirmed
              </span>
            </div>
            <p className="lp-console__value">Leaking tap · Tomorrow · Alice</p>
          </div>
        </div>
      </div>

      <div className="lp-console lp-console--sl lp-ch-sl">
        <span className="lp-console__tap" />
        <div className="lp-console__head">
          <span className="lp-console__chan">CH 02 / Guardian</span>
          <span className="lp-console__status">Monitoring</span>
        </div>
        <div className="lp-console__body">
          <div className="lp-console__row">
            <div className="lp-console__line">
              <span className="lp-console__label">Risk</span>
              <span className="lp-stamp lp-stamp--high">High risk</span>
            </div>
            <div className="lp-meter">
              <span className="lp-meter__track">
                <span className="lp-meter__fill" />
              </span>
              <span className="lp-meter__score">80</span>
            </div>
          </div>
          <div className="lp-console__row">
            <span className="lp-console__label">Trusted contact</span>
            <div className="lp-console__line">
              <span className="lp-console__value">Ada (daughter)</span>
              <span className="lp-console__note">Simulated alert</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Hero() {
  return (
    <section className="lp-hero" aria-labelledby="lp-hero-title">
      <div className="lp-wrap lp-hero__grid">
        <div className="lp-hero__copy">
          <p className="lp-kicker lp-rise">
            Dead Air <span className="lp-kicker__sep">/</span> Voice operations
          </p>

          <h1 id="lp-hero-title" className="lp-hero__title lp-rise lp-rise--1">
            <span className="lp-hero__line">One engine.</span>{" "}
            <span className="lp-hero__line">Two lines of{"\u00a0"}defense.</span>
          </h1>

          <p className="lp-hero__lede lp-rise lp-rise--2">
            <span className="lp-hero__name">DeadRinger</span> answers for the
            plumber. <span className="lp-hero__name">Saltline</span> shields the
            family. Same deterministic call engine, two purpose-built consoles.
          </p>

          <div className="lp-hero__actions lp-rise lp-rise--3">
            <a className="lp-btn lp-ch-dr" href={DEADRINGER_URL} target="_blank" rel="noopener noreferrer">
              Open DeadRinger
              <ArrowRight />
            </a>
            <a className="lp-btn lp-ch-sl" href={SALTLINE_URL} target="_blank" rel="noopener noreferrer">
              Open Saltline
              <ArrowRight />
            </a>
          </div>

          {/* The wrapper clips the separator that leads each wrapped line. */}
          <div className="lp-hero__meta lp-rise lp-rise--4">
            <ul className="lp-hero__meta-list" role="list">
              <li>Browser demo</li>
              <li>No signup</li>
              <li>Alerts are simulated</li>
            </ul>
          </div>
        </div>

        <div className="lp-hero__visual lp-rise lp-rise--3" aria-hidden="true">
          <ConsolePreview />
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// The skeleton
// ---------------------------------------------------------------------------

function Skeleton() {
  return (
    <section className="lp-skeleton" aria-labelledby="lp-skeleton-title">
      <div className="lp-wrap">
        <div className="lp-skeleton__grid">
          <div className="lp-skeleton__intro">
            <p className="lp-kicker">The skeleton</p>
            <h2 id="lp-skeleton-title" className="lp-h2">
              One foundation. Two products.
            </h2>
            <p className="lp-body">
              The engine, voice layer, and UI system are shared. DeadRinger and
              Saltline only add their own profile, language, and readouts.
            </p>
          </div>

          <div className="lp-skeleton__diagram lp-skel">
            <ol
              className="lp-skel__layers"
              role="list"
              aria-label="Shared engine, voice layer, and UI system"
            >
              {LAYERS.map((layer) => (
                <li key={layer.name} className="lp-skel__layer">
                  <span className="lp-skel__name">{layer.name}</span>
                  <span className="lp-skel__desc">{layer.detail}</span>
                </li>
              ))}
            </ol>

            <ul className="lp-skel__apps" role="list">
              {APPS.map((app) => (
                <li key={app.id} className={`lp-skel__app lp-ch-${app.id}`}>
                  <span className="lp-skel__node" aria-hidden="true" />
                  <span className="lp-skel__name">{app.name}</span>
                  <span className="lp-skel__chan">{app.channel}</span>
                  <span className="lp-skel__track" aria-hidden="true" />
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Product cards
// ---------------------------------------------------------------------------

function Apps() {
  return (
    <section className="lp-apps" aria-labelledby="lp-apps-title">
      <div className="lp-wrap">
        <h2 id="lp-apps-title" className="lp-sr-only">
          The two apps
        </h2>
        <div className="lp-cards">
          {APPS.map((app, index) => (
            <article
              key={app.id}
              className={`lp-card lp-ch-${app.id} lp-rise lp-rise--${5 + index}`}
            >
              <p className="lp-card__chan">{app.channel}</p>
              <h3 className="lp-card__title">{app.name}</h3>
              <p className="lp-card__desc">{app.description}</p>
              <ul className="lp-card__list" role="list">
                {app.points.map((point) => (
                  <li key={point} className="lp-card__item">
                    {point}
                  </li>
                ))}
              </ul>
              <div className="lp-card__foot">
                {/* The link's ::after stretches over the card, so the whole
                    card is one target with one clear name. */}
                <a className="lp-card__link" href={app.href} target="_blank" rel="noopener noreferrer">
                  {app.cta}
                  <ArrowRight />
                </a>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Closing strip and footer
// ---------------------------------------------------------------------------

function Closing() {
  return (
    <section className="lp-closing" aria-labelledby="lp-closing-title">
      <div className="lp-wrap lp-closing__grid">
        <h2 id="lp-closing-title" className="lp-h2 lp-closing__title">
          Same skeleton. Different job.
        </h2>
        <div className="lp-closing__copy">
          <p className="lp-closing__text">
            Open either console and try a preset call. No account needed.
          </p>
          <p className="lp-closing__note">
            Alerts and phone calls are simulated in this browser demo.
          </p>
        </div>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="lp-footer">
      <div className="lp-wrap lp-footer__inner">
        <div className="lp-footer__id">
          <span className="lp-footer__mark">Dead Air</span>
          <span className="lp-footer__credit">Built with Kiro for Kiroween 2026</span>
        </div>
        <nav className="lp-footer__nav" aria-label="Footer">
          <a className="lp-footer__link" href={DEADRINGER_URL} target="_blank" rel="noopener noreferrer">
            DeadRinger
          </a>
          <a className="lp-footer__link" href={SALTLINE_URL} target="_blank" rel="noopener noreferrer">
            Saltline
          </a>
          <a className="lp-footer__link" href="#top">
            Back to top
            <ArrowUp />
          </a>
        </nav>
      </div>
    </footer>
  );
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

export function App() {
  return (
    <div className="lp-page" id="top">
      <a className="lp-skip" href="#main">
        Skip to main content
      </a>

      <Header />

      <main id="main" className="lp-main" tabIndex={-1}>
        <Hero />
        <Skeleton />
        <Apps />
        <Closing />
      </main>

      <Footer />
    </div>
  );
}
