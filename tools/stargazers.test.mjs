import { describe, expect, it } from "vitest";
import { decodeFeed } from "../src/app/features/stargazers/feed";
import { decode, encode, merge, stargazers } from "./stargazers.mjs";

const star = (login, id, iso) => ({ login, id, time: Date.parse(iso) });

describe("stargazer feed", () => {
  it("round-trips through the page's decoder", () => {
    const stars = [star("b", 2, "2026-10-02T08:00:00Z"), star("a", 1, "2026-10-01T09:30:00Z")];
    const feed = JSON.parse(encode(stars));
    expect(decode(feed)).toEqual([stars[1], stars[0]]);
    expect(decodeFeed(feed).map((s) => [s.user.login, s.starred_at])).toEqual([
      ["a", "2026-10-01T09:30:00.000Z"],
      ["b", "2026-10-02T08:00:00.000Z"],
    ]);
    expect(decodeFeed(feed)[0].user.avatar_url).toBe(
      "https://avatars.githubusercontent.com/u/1?v=4",
    );
  });

  it("keeps knots once tied, at their first star, under the current login", () => {
    const tied = [
      star("old-name", 1, "2026-10-01T00:00:00Z"),
      star("gone", 2, "2026-10-02T00:00:00Z"),
    ];
    const now = [
      star("new-name", 1, "2026-10-05T00:00:00Z"),
      star("fresh", 3, "2026-10-06T00:00:00Z"),
    ];
    expect(merge(tied, now)).toEqual([
      star("new-name", 1, "2026-10-01T00:00:00Z"),
      star("gone", 2, "2026-10-02T00:00:00Z"),
      star("fresh", 3, "2026-10-06T00:00:00Z"),
    ]);
  });
  it("excludes the repository owner from both old and new records across handle changes", () => {
    const saved = [star("old-owner", 1, "2026-01-01"), star("other", 2, "2026-01-02")];
    const fresh = [star("renamed-owner", 1, "2026-02-01")];
    expect(merge(saved, fresh, 1)).toEqual([saved[1]]);
  });
});

describe("stargazer refresh", () => {
  it.each([401, 403, 429])(
    "keeps the saved snapshot on HTTP %s after a full page",
    async (status) => {
      const page = Array.from({ length: 100 }, (_, id) => ({
        starred_at: "2026-01-01T00:00:00Z",
        user: { id, login: `user-${id}` },
      }));
      let calls = 0;
      const request = async () =>
        ++calls === 1 ? Response.json(page) : new Response(null, { status });
      expect(await stargazers("owner/repo", "", request)).toBeNull();
      expect(calls).toBe(2);
    },
  );

  it("reads public stars without a token and surfaces unexpected HTTP errors", async () => {
    expect(
      await stargazers("owner/repo", "", async (_, options) => {
        expect(options.headers).not.toHaveProperty("authorization");
        return Response.json([]);
      }),
    ).toEqual([]);
    await expect(
      stargazers("owner/repo", "test-only", async () => new Response(null, { status: 401 })),
    ).rejects.toThrow("401");
    await expect(
      stargazers("owner/repo", "", async () => new Response(null, { status: 404 })),
    ).rejects.toThrow("404");
  });
});
