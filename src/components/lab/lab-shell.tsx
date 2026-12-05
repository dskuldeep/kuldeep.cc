"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LabData } from "@/lib/lab";
import type { Lab } from "./engine";
import { datasetIndexFor, mapPercent, routeOf, STATION_X, WALK } from "./stations";

type Mode = "pending" | "lab" | "plain";

const NAV = [
  { href: "/writing", label: "Writing", station: "writing" },
  { href: "/data", label: "Data", station: "data" },
  { href: "/projects", label: "Projects", station: "projects" },
  { href: "/about", label: "About", station: "about" },
];

function setLabClass(on: boolean) {
  document.documentElement.classList.toggle("lab-on", on);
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

  const walkIndex = WALK.findIndex((w) => w.station === route.station);
  const here = WALK[walkIndex] ?? WALK[0];
  const sheetOpen = mode === "lab" && (route.item || project !== null) && !collapsed;

  const go = useCallback((href: string) => router.push(href, { scroll: false }), [router]);
  const walk = useCallback(
    (dir: 1 | -1) => {
      const step = Math.max(0, Math.min(WALK.length - 1, walkIndex + dir));
      let target = route.item && dir < 0 ? walkIndex : step;
      if (WALK[target].href === pathname) target = step;
      if (WALK[target].href !== pathname) go(WALK[target].href);
    },
    [walkIndex, route.item, pathname, go],
  );
  const walkRef = useRef(walk);
  walkRef.current = walk;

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
          walk: (d) => walkRef.current(d),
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
    labRef.current.setRoute({
      station: route.station,
      post: route.post,
      dataset: datasetIndexFor(route.datasetPath, data.datasets),
    });
  }, [ready, route, data]);

  // A new page always opens the sheet fully; a new stop closes any project card.
  useEffect(() => {
    setCollapsed(false);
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
    let acc = 0;
    let lock = 0;
    const inSheet = (t: EventTarget | null) => t instanceof Element && !!t.closest(".lab-sheet, .lab-doc, input, textarea, select");
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (route.item || project !== null)) {
        if (project !== null) setProject(null);
        else if (WALK[walkIndex].href === pathname) setCollapsed(true);
        else go(WALK[walkIndex].href);
        return;
      }
      if (inSheet(e.target) || sheetOpen) return;
      if (["ArrowRight", "ArrowDown", "PageDown"].includes(e.key)) {
        e.preventDefault();
        walkRef.current(1);
      } else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key)) {
        e.preventDefault();
        walkRef.current(-1);
      }
    };
    const onWheel = (e: WheelEvent) => {
      if (inSheet(e.target) || (e.target instanceof Element && e.target.closest(".lab-tag"))) return;
      e.preventDefault();
      const now = performance.now();
      if (now < lock) return;
      acc += e.deltaY + e.deltaX;
      if (Math.abs(acc) > 70) {
        walkRef.current(acc > 0 ? 1 : -1);
        acc = 0;
        lock = now + 1300;
      }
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
          <div className="lab-map" aria-hidden="true">
            <i />
            {WALK.slice(1).map((w) => (
              <span key={w.station} className={w.station === route.station ? "on" : ""} style={{ left: `${mapPercent(STATION_X[w.station])}%` }}>
                <b />
                {w.name}
              </span>
            ))}
            <em style={{ left: `${mapPercent(STATION_X[route.station])}%` }} />
          </div>
          <div className="lab-walk">
            <button type="button" onClick={() => walk(-1)} disabled={walkIndex <= 0 && !route.item} aria-label="Walk left">
              ←
            </button>
            <div className="lab-where" aria-live="polite">
              <b>{here.name}</b>
              <span>{here.hint}</span>
            </div>
            <button type="button" onClick={() => walk(1)} disabled={walkIndex >= WALK.length - 1} aria-label="Walk right">
              →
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
