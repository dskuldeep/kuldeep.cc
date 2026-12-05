import { getPage, getProjects, getPublishedPosts } from "@/lib/content";
import { DATASETS, robotsStudy } from "@/lib/data";
import { SITE } from "@/lib/site";

/**
 * Everything the 3D lab draws, read from D1 (posts, projects, pages) and the
 * bundled datasets on every request. Publishing in /admin changes the scene on
 * the next page load: no code change or rebuild.
 */
export interface LabData {
  name: string;
  tagline: string;
  role: string;
  posts: { slug: string; title: string; kind: string; date: string | null }[];
  projects: { id: number; title: string; description: string; url: string | null; year: number | null }[];
  datasets: { slug: string; path: string; title: string; records: number }[];
  robots: {
    path: string;
    steps: { label: string; n: number; caption: string; hit: number; pool: number; signal: boolean }[];
  };
}

/** Notebooks drawn on the bench; older posts stay one click away in the full list. */
export const LAB_MAX_POSTS = 12;
export const LAB_MAX_PROJECTS = 8;

const fmt = (n: number) => n.toLocaleString("en-US");

export async function getLabData(): Promise<LabData> {
  const [posts, projects, home] = await Promise.all([getPublishedPosts(), getProjects(), getPage("home")]);
  const robotsEntry = DATASETS.find((d) => d.slug === "robots-txt-study");
  const s = robotsStudy.sample;
  const h = robotsStudy.headline;
  const gpt = robotsStudy.bots.find((b) => b.token === "GPTBot");
  const gptBlocked = gpt?.blocked ?? Math.round((h.blocksGptbotPct / 100) * s.withRobots);

  return {
    name: SITE.name,
    tagline: home?.title ?? SITE.tagline,
    role: "Head of Marketing at Maxim AI",
    posts: posts.slice(0, LAB_MAX_POSTS).map((p) => ({
      slug: p.slug,
      title: p.title,
      kind: p.tags[0] ?? "Essay",
      date: p.publishedAt,
    })),
    projects: projects.slice(0, LAB_MAX_PROJECTS).map((p) => ({
      id: p.id,
      title: p.title,
      description: p.description,
      url: p.url,
      year: p.year,
    })),
    datasets: DATASETS.map((d) => ({ slug: d.slug, path: d.path, title: d.title, records: d.records })),
    robots: {
      path: robotsEntry?.path ?? "/data/ai-search/robots-txt-study",
      steps: [
        { label: "All sites", n: s.domains, caption: `top sites in the study, one particle each`, hit: s.domains, pool: s.domains, signal: false },
        { label: "Has robots.txt", n: s.withRobots, caption: `have a robots.txt file at all`, hit: s.withRobots, pool: s.domains, signal: false },
        { label: "Blocks any AI bot", n: h.blocksAnyAi, caption: `of those ${fmt(s.withRobots)} block at least one AI crawler: ${h.blocksAnyAiPct}%`, hit: h.blocksAnyAi, pool: s.withRobots, signal: true },
        { label: "Blocks GPTBot", n: gptBlocked, caption: `block OpenAI’s training crawler, GPTBot: ${h.blocksGptbotPct}%`, hit: gptBlocked, pool: s.withRobots, signal: true },
        { label: "Lets search in", n: h.splitSearchTraining, caption: `of the ${fmt(gptBlocked)} GPTBot blockers still let OAI-SearchBot through: ${h.splitSearchTrainingPct}%`, hit: h.splitSearchTraining, pool: gptBlocked, signal: true },
        { label: "Has llms.txt", n: s.withLlmsTxt, caption: `publish an llms.txt: ${h.llmsTxtPct}% of all ${fmt(s.domains)}`, hit: s.withLlmsTxt, pool: s.domains, signal: true },
      ],
    },
  };
}
