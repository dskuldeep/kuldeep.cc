"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LabData } from "@/lib/lab";
import type { Lab } from "./engine";
import { datasetIndexFor, mapPercent, routeOf, WALK, type Station } from "./stations";

type Mode = "pending" | "lab" | "plain";

/** How long a section-to-section camera move takes, plus a beat; input is ignored meanwhile. */
const STEP_LOCK_MS = 1900;
/** Wheel silence that ends a scroll gesture (trackpad inertia keeps firing for a while). */
const WHEEL_QUIET_MS = 300;

const NAV = [
  { href: "/writing", label: "Writing", station: "writing" },
  { href: "/data", label: "Data", station: "data" },
  { href: "/projects", label: "Projects", station: "projects" },
  { href: "/about", label: "About", station: "about" },
];

function setLabClass(on: boolean) {
  document.documentElement.classList.toggle("lab-on", on);
}

type Item = { title: string; sub?: string; href?: string; project?: number };

const NOUN: Partial<Record<Station, string>> = { writing: "essays", data: "datasets", projects: "projects" };

/** The things to browse at each stop, in the order they sit on the bench. */
function itemsOf(station: Station, data: LabData | null): Item[] {
  if (!data) return [];
  if (station === "writing") return data.posts.map((p) => ({ title: p.title, sub: p.kind, href: `/writing/${p.slug}` }));
  if (station === "data") return data.datasets.map((d) => ({ title: d.title, href: d.path }));
  if (station === "robots") return data.robots.steps.map((s) => ({ title: s.label, sub: s.caption }));
  if (station === "projects") return data.projects.map((p) => ({ title: p.title, sub: p.description || undefined, project: p.id }));
  return [];
}

/**
 * The public site inside the 3D lab. Server-rendered pages stay exactly as they
 * are (same URLs, same HTML); in lab mode the stop pages (/, /writing, /data,
 * /projects) are replaced by the scene, and individual pages (an essay, a
 * dataset, About) open in a sheet over it. Plain view is today's site.
 */
export function LabShell({
  header,
  footer,
  children,
}: {
  header: React.ReactNode;
  footer: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const route = useMemo(() => routeOf(pathname), [pathname]);
  const [mode, setMode] = useState<Mode>("pending");
  const [ready, setReady] = useState(false);
  const [data, setData] = useState<LabData | null>(null);
  const [project, setProject] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const labRef = useRef<Lab | null>(null);

  const arriveCollapsed = useRef(false);

  const walkIndex = Math.max(0, WALK.findIndex((w) => w.station === route.station));
  const here = WALK[walkIndex];
  const sheetOpen = mode === "lab" && (route.item || project !== null) && !collapsed;
  const items = useMemo(() => itemsOf(route.station, data), [route.station, data]);

  // Which item of this stop has its page open (the camera comes close to it).
  const routeIdx = useMemo(() => {
    if (!data) return null;
    if (route.post) {
      const k = data.posts.findIndex((p) => p.slug === route.post);
      return k >= 0 ? k : null;
    }
    if (route.station === "data" && route.datasetPath) return datasetIndexFor(route.datasetPath, data.datasets) ?? null;
    if (route.station === "projects" && project !== null) {
      const k = data.projects.findIndex((p) => p.id === project);
      return k >= 0 ? k : null;
    }
    return null;
  }, [data, route, project]);
  const reading = routeIdx !== null;
  const cur = routeIdx;

  const go = useCallback((href: string) => router.push(href, { scroll: false }), [router]);

  const toSection = useCallback(
    (k: number) => {
      const w = WALK[Math.max(0, Math.min(WALK.length - 1, k))];
      arriveCollapsed.current = innerWidth <= 860 && routeOf(w.href).item;
      setProject(null);
      if (w.href !== pathname) go(w.href);
      else setCollapsed(arriveCollapsed.current);
    },
    [pathname, go],
  );

  /** Scroll, swipe, arrow keys and the walk bar move from section to section; items are hovered and clicked in the scene. */
  const walk = useCallback((dir: 1 | -1) => toSection(walkIndex + dir), [walkIndex, toSection]);
  const walkRef = useRef(walk);
  const gesture = useRef({ acc: 0, lock: 0, last: 0, armed: true });
  walkRef.current = walk;

  const atStart = walkIndex === 0;
  const atEnd = walkIndex === WALK.length - 1;
  const nextLabel = WALK[walkIndex + 1]?.name ?? "End";
  const prevLabel = WALK[walkIndex - 1]?.name ?? "";

  // Decide the mode once on the client (the boot script already chose before paint).
  useEffect(() => {
    setMode(document.documentElement.classList.contains("lab-on") ? "lab" : "plain");
    return () => setLabClass(false);
  }, []);

  // Live D1 content for the scene: posts, projects, datasets.
  useEffect(() => {
    if (mode !== "lab" || data) return;
    let alive = true;
    fetch("/api/lab", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<LabData>) : Promise.reject(r.status)))
      .then((d) => {
        if (alive) setData(d);
      })
      .catch(() => {
        if (!alive) return;
        setLabClass(false);
        setMode("plain");
      });
    return () => {
      alive = false;
    };
  }, [mode, data]);

  // Start the engine once data and the canvas are there.
  useEffect(() => {
    if (mode !== "lab" || !data || !canvasRef.current || !layerRef.current) return;
    let alive = true;
    import("./engine")
      .then(({ createLab }) => {
        if (!alive || !canvasRef.current || !layerRef.current) return;
        labRef.current = createLab({
          canvas: canvasRef.current,
          layer: layerRef.current,
          data,
          reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
          navigate: (href) => {
            setProject(null);
            go(href);
          },
          openProject: (id) => {
            setCollapsed(false);
            setProject(id);
          },
          walk: (d) => {
            const g = gesture.current;
            if (performance.now() < g.lock) return;
            g.lock = performance.now() + STEP_LOCK_MS;
            walkRef.current(d);
          },
        });
        setReady(true);
      })
      .catch((e) => {
        console.error(e);
        if (!alive) return;
        setLabClass(false);
        setMode("plain");
      });
    return () => {
      alive = false;
      labRef.current?.dispose();
      labRef.current = null;
      setReady(false);
    };
    // The engine lives for the whole visit; route changes go through setRoute.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, data]);

  // Route → camera.
  useEffect(() => {
    if (!ready || !labRef.current || !data) return;
    const st = route.station;
    const at = cur ?? undefined;
    labRef.current.setRoute({
      station: st,
      post: st === "writing" && at !== undefined ? data.posts[at]?.slug : undefined,
      dataset: st === "data" ? at : undefined,
      project: st === "projects" ? at : undefined,
      open: reading,
    });
  }, [ready, route.station, cur, reading, data]);

  // A new page opens the sheet fully (or as a pill, when walked into on a phone); a new stop closes any project card.
  useEffect(() => {
    setCollapsed(arriveCollapsed.current);
    arriveCollapsed.current = false;
    setProject(null);
  }, [pathname]);

  // Sheet → frame the scene in the space it leaves.
  useEffect(() => {
    if (!ready || !labRef.current) return;
    const wide = innerWidth > 860;
    labRef.current.setSheet(sheetOpen, wide ? "right" : "bottom", wide ? Math.min(720, innerWidth * 0.52) : innerHeight * 0.72);
    if (sheetOpen) sheetRef.current?.focus({ preventScroll: true });
  }, [ready, sheetOpen]);

  // Keyboard, wheel: walk the bench when no sheet is reading.
  useEffect(() => {
    if (mode !== "lab") return;
    // Gesture state lives in a ref: this effect re-runs on every route change,
    // and a fresh lock there let trackpad inertia walk straight past sections.
    const g = gesture.current;
    const step = (dir: 1 | -1) => {
      g.lock = performance.now() + STEP_LOCK_MS;
      g.armed = false;
      g.acc = 0;
      walkRef.current(dir);
    };
    const inSheet = (t: EventTarget | null) => t instanceof Element && !!t.closest(".lab-sheet, .lab-doc, input, textarea, select");
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (project !== null) setProject(null);
        else if (route.item && WALK[walkIndex].href === pathname) setCollapsed(true);
        else if (route.item) go(WALK[walkIndex].href);
        return;
      }
      if (inSheet(e.target) || sheetOpen) return;

      const dir = ["ArrowRight", "ArrowDown", "PageDown"].includes(e.key) ? 1 : ["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key) ? -1 : 0;
      if (!dir) return;
      e.preventDefault();
      if (e.repeat || performance.now() < g.lock) return;
      step(dir);
    };
    const onWheel = (e: WheelEvent) => {
      if (inSheet(e.target) || (e.target instanceof Element && e.target.closest(".lab-tag"))) return;
      e.preventDefault();
      // One gesture, one section: after a step, wait for the camera move to end
      // and for the wheel to go quiet (trackpad inertia) before the next one.
      const now = performance.now();
      const quiet = now - g.last > WHEEL_QUIET_MS;
      g.last = now;
      if (quiet) g.armed = true;
      if (!g.armed || now < g.lock) {
        g.acc = 0;
        return;
      }
      g.acc += Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (Math.abs(g.acc) > 40) step(g.acc > 0 ? 1 : -1);
    };
    addEventListener("keydown", onKey);
    addEventListener("wheel", onWheel, { passive: false });
    return () => {
      removeEventListener("keydown", onKey);
      removeEventListener("wheel", onWheel);
    };
  }, [mode, route.item, project, sheetOpen, walkIndex, pathname, go]);

  const togglePlain = () => {
    const toLab = mode !== "lab";
    try {
      localStorage.setItem("lab", toLab ? "lab" : "plain");
    } catch {
      // Private mode: the choice lasts for this visit only.
    }
    setLabClass(toLab);
    setMode(toLab ? "lab" : "plain");
  };

  const lab = mode === "lab";
  const proj = project !== null ? data?.projects.find((p) => p.id === project) : null;
  const closeHref = WALK[walkIndex]?.href ?? "/";
  const selfStop = closeHref === pathname;

  return (
    <>
      {lab && (
        <div className={`lab-stage${sheetOpen ? " with-sheet" : ""}`} aria-hidden={sheetOpen ? true : undefined}>
          <canvas ref={canvasRef} className="lab-canvas" aria-hidden="true" />
          <div ref={layerRef} className="lab-layer" />
          <nav className="lab-nav" aria-label="Main">
            <Link className="lab-logo" href="/" scroll={false}>
              Kuldeep Paul
            </Link>
            <div className="lab-links">
              {NAV.map((n) => (
                <Link key={n.href} href={n.href} scroll={false} aria-current={route.station === n.station || (n.station === "data" && route.station === "robots") ? "page" : undefined}>
                  {n.label}
                </Link>
              ))}
            </div>
          </nav>
          <nav className="lab-map" aria-label="Sections">
            <i />
            <i className="done" style={{ width: `${mapPercent(walkIndex)}%` }} />
            {WALK.map((w, k) => (
              <Link
                key={w.station}
                href={w.href}
                scroll={false}
                className={k === walkIndex ? "on" : k < walkIndex ? "past" : ""}
                style={{ left: `${mapPercent(k)}%` }}
                aria-current={k === walkIndex ? "step" : undefined}
              >
                <b>{k + 1}</b>
                <span>{w.name}</span>
              </Link>
            ))}
          </nav>
          {items.length > 0 && route.station !== "robots" && (
            <nav className="lab-chips" aria-label={`${here.name}: open an item`}>
              {items.map((it, k) =>
                it.href ? (
                  <Link key={k} href={it.href} scroll={false} className={k === cur ? "on" : ""}>
                    <span>{it.title}</span>
                  </Link>
                ) : (
                  <button key={k} type="button" className={it.project === project ? "on" : ""} onClick={() => { setCollapsed(false); setProject(it.project ?? null); }}>
                    <span>{it.title}</span>
                  </button>
                ),
              )}
            </nav>
          )}
          <div className="lab-walk">
            <button type="button" className="lab-step" onClick={() => walk(-1)} disabled={atStart} aria-label={`Back: ${prevLabel}`}>
              <span aria-hidden="true">←</span>
              <em>{prevLabel}</em>
            </button>
            <div className="lab-where" aria-live="polite">
              <small>
                {walkIndex + 1} / {WALK.length}
                {items.length > 0 && NOUN[route.station] ? ` · ${items.length} ${NOUN[route.station]}` : ""}
              </small>
              <b>{walkIndex === 0 && data ? data.name : here.name}</b>
              <span>{here.hint}</span>
            </div>
            <button type="button" className="lab-step next" onClick={() => walk(1)} disabled={atEnd} aria-label={`Next: ${nextLabel}`}>
              <em>{nextLabel}</em>
              <span aria-hidden="true">→</span>
            </button>
          </div>
          {!ready && <div className="lab-load">Switching on the lamp…</div>}
        </div>
      )}

      <div
        ref={sheetRef}
        className={`lab-doc flex flex-1 flex-col${lab ? (route.item ? " lab-sheet" : " lab-hidden") : ""}${collapsed ? " collapsed" : ""}`}
        tabIndex={lab && route.item ? -1 : undefined}
        role={lab && route.item ? "dialog" : undefined}
        aria-label={lab && route.item ? "Page" : undefined}
      >
        {lab && route.item && (
          <div className="lab-sheet-bar">
            <button type="button" onClick={() => setCollapsed((c) => !c)} aria-expanded={!collapsed}>
              {collapsed ? "Show page" : "Look at the lab"}
            </button>
            {selfStop ? (
              <button type="button" onClick={() => setCollapsed(true)}>
                Close ✕
              </button>
            ) : (
              <Link href={closeHref} scroll={false} aria-label="Close and go back to the bench">
                Close ✕
              </Link>
            )}
          </div>
        )}
        <div className="lab-chrome">{header}</div>
        <main className="col flex-1">{children}</main>
        <div className="lab-chrome">{footer}</div>
      </div>

      {lab && proj && (
        <div className={`lab-doc lab-sheet lab-project${collapsed ? " collapsed" : ""}`} role="dialog" aria-label={proj.title} tabIndex={-1}>
          <div className="lab-sheet-bar">
            <button type="button" onClick={() => setCollapsed((c) => !c)} aria-expanded={!collapsed}>
              {collapsed ? "Show project" : "Look at the lab"}
            </button>
            <button type="button" onClick={() => setProject(null)}>
              Close ✕
            </button>
          </div>
          <main className="col">
            <h1 className="statement">{proj.title}</h1>
            {proj.year && <p className="meta mt-4">{proj.year}</p>}
            {proj.description && <p className="lede mt-6">{proj.description}</p>}
            {proj.url && (
              <p className="mt-8">
                <a className="link" href={proj.url} target={proj.url.startsWith("http") ? "_blank" : undefined} rel="noreferrer">
                  Visit {proj.title} →
                </a>
              </p>
            )}
          </main>
        </div>
      )}

      <button type="button" className={`lab-toggle${sheetOpen ? " under-sheet" : ""}`} onClick={togglePlain} hidden={mode === "pending"}>
        {lab ? "Plain view" : "Lab view"}
      </button>
    </>
  );
}
