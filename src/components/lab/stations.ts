/** Stops on the lab bench and how the site's real URLs map onto them. */
export type Station = "home" | "writing" | "data" | "robots" | "projects" | "about";

export const ROBOTS_PATH = "/data/ai-search/robots-txt-study";

/** Bench x position of each stop (world units), shared by the scene and the minimap. */
export const STATION_X: Record<Station, number> = {
  home: -8.4,
  writing: -5.6,
  data: -1.5,
  robots: 2.8,
  projects: 6.4,
  about: 9.2,
};

export const WALK: { station: Station; href: string; name: string; hint: string }[] = [
  { station: "home", href: "/", name: "Start", hint: "Walk the bench left to right: press →, scroll or swipe" },
  { station: "writing", href: "/writing", name: "Writing", hint: "Hover a notebook for its title, click to read" },
  { station: "data", href: "/data", name: "Data", hint: "Hover a jar for its title, click to open" },
  { station: "robots", href: ROBOTS_PATH, name: "Experiment", hint: "Sort 10,000 sites with the console on the collider" },
  { station: "projects", href: "/projects", name: "Projects", hint: "Hover a jar for the project, click for more" },
  { station: "about", href: "/about", name: "About", hint: "Who runs this lab" },
];

export interface RouteInfo {
  station: Station;
  /** True when the URL is an individual page that opens in the sheet over the scene. */
  item: boolean;
  post?: string;
  datasetPath?: string;
}

export function routeOf(pathname: string): RouteInfo {
  const p = pathname.replace(/\/+$/, "") || "/";
  if (p === "/") return { station: "home", item: false };
  if (p === "/writing") return { station: "writing", item: false };
  if (p.startsWith("/writing/")) return { station: "writing", item: true, post: decodeURIComponent(p.slice(9)) };
  if (p === ROBOTS_PATH) return { station: "robots", item: true };
  if (p === "/data") return { station: "data", item: false };
  if (p.startsWith("/data/")) return { station: "data", item: true, datasetPath: p };
  if (p === "/projects") return { station: "projects", item: false };
  if (p === "/about") return { station: "about", item: true };
  return { station: "home", item: true };
}

/** Longest dataset path that prefixes the URL, so /data/ai-search/crawlers/gptbot lights the crawler jar. */
export function datasetIndexFor(path: string | undefined, datasets: { path: string }[]): number | undefined {
  if (!path) return undefined;
  let best = -1;
  let len = 0;
  datasets.forEach((d, i) => {
    if ((path === d.path || path.startsWith(d.path + "/")) && d.path.length > len) {
      best = i;
      len = d.path.length;
    }
  });
  return best >= 0 ? best : undefined;
}

/** Minimap position of stop i: evenly spaced, left to right, in walking order. */
export const mapPercent = (i: number) => 4 + (i / (WALK.length - 1)) * 92;

/** Runs before first paint: decides whether this visit gets the lab, to avoid a flash of the plain page. */
export const LAB_BOOT = `try{var d=document.documentElement,c=document.createElement('canvas');if(!/bot|crawl|spider|slurp|lighthouse|preview/i.test(navigator.userAgent)&&localStorage.getItem('lab')!=='plain'&&!matchMedia('(prefers-reduced-motion: reduce)').matches&&c.getContext('webgl2'))d.classList.add('lab-on')}catch(e){}`;
