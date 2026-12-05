// Writes public/stargazers.json from the repo's GitHub stargazers, in the compact feed the stargazer
// rope reads: {"v":1,"t0":<first star, epoch s>,"s":[[login, user id, seconds since the previous star], …]}.
// About 30 bytes a star. Knots stay once tied: someone who unstars keeps their knot and number.
// Run by the Pages build; locally: GITHUB_TOKEN=$(gh auth token) node tools/stargazers.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const FILE = new URL("../public/stargazers.json", import.meta.url);

/** [{login, id, time (ms)}] → the feed, one star per line so a new star is a one-line diff. */
export function encode(stars) {
  const sorted = [...stars].sort((a, b) => a.time - b.time);
  const t0 = Math.floor((sorted[0]?.time ?? 0) / 1000);
  let prev = t0;
  const rows = sorted.map(({ login, id, time }) => {
    const t = Math.floor(time / 1000);
    const row = JSON.stringify([login, id, t - prev]);
    prev = t;
    return row;
  });
  return `{"v":1,"t0":${t0},"s":[\n${rows.join(",\n")}\n]}\n`;
}

/** The feed → [{login, id, time (ms)}]. */
export function decode(feed) {
  if (feed?.v !== 1) return [];
  let t = feed.t0;
  return feed.s.map(([login, id, dt]) => ({ login, id, time: (t += dt) * 1000 }));
}

/** Everyone already on the rope plus the current stargazers, by user id: the first star's time, the latest login. */
export function merge(tied, current, ownerId) {
  const byId = new Map(tied.map((s) => [s.id, s]));
  for (const s of current) {
    const had = byId.get(s.id);
    byId.set(s.id, had ? { ...had, login: s.login } : s);
  }
  return [...byId.values()].filter((star) => star.id !== ownerId);
}

// shortcut: fetches every page each run (100 stars a call); fetch only the newest pages past ~50k stars.
export async function stargazers(repo, token, request = fetch) {
  const stars = [];
  for (let page = 1; ; page++) {
    const res = await request(
      `https://api.github.com/repos/${repo}/stargazers?per_page=100&page=${page}`,
      {
        signal: AbortSignal.timeout(15000),
        headers: {
          accept: "application/vnd.github.star+json",
          "x-github-api-version": "2022-11-28",
          ...(token && { authorization: `Bearer ${token}` }),
        },
      },
    );
    if ((res.status === 401 && !token) || res.status === 403 || res.status === 429) {
      console.warn(`GitHub star refresh unavailable (HTTP ${res.status}); using the saved feed.`);
      return null;
    }
    if (!res.ok) throw new Error(`GitHub returned ${res.status}`);
    const list = await res.json();
    for (const { starred_at, user } of list)
      if (user) stars.push({ login: user.login, id: user.id, time: Date.parse(starred_at) });
    if (list.length < 100) return stars;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo))
    throw new Error("Set GITHUB_REPOSITORY to owner/repository");
  let ownerId = Number(process.env.GITHUB_REPOSITORY_OWNER_ID);
  if (!ownerId) {
    const response = await fetch(`https://api.github.com/repos/${repo}`, {
      headers: process.env.GITHUB_TOKEN
        ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
        : {},
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`Reading repository owner failed (HTTP ${response.status})`);
    ownerId = (await response.json()).owner?.id;
  }
  if (!Number.isSafeInteger(ownerId) || ownerId < 1) throw new Error("Missing repository owner ID");
  let saved;
  try {
    const feed = JSON.parse(readFileSync(FILE, "utf8"));
    if (feed.v !== 1 || !Number.isSafeInteger(feed.t0) || !Array.isArray(feed.s)) {
      throw new Error("Invalid saved stargazer feed");
    }
    if (
      !feed.s.every(
        (row) =>
          Array.isArray(row) &&
          row.length === 3 &&
          typeof row[0] === "string" &&
          row[0].length > 0 &&
          Number.isSafeInteger(row[1]) &&
          row[1] > 0 &&
          Number.isSafeInteger(row[2]) &&
          row[2] >= 0,
      )
    ) {
      throw new Error("Invalid entries in saved stargazer feed");
    }
    saved = decode(feed);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const current = await stargazers(repo, process.env.GITHUB_TOKEN);
  if (!current && !saved) throw new Error("No saved stargazer feed is available");
  const all = merge(saved ?? [], current ?? [], ownerId);
  writeFileSync(FILE, encode(all));
  console.log(`${all.length} knots`);
}
