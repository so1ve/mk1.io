import type { APIContext } from "astro";

import { SITE } from "../data/site";
import { escapeHtml } from "../lib/format";
import { getPublishedPosts } from "../lib/posts";

interface SitemapEntry {
	path: string;
	lastmod?: string;
}

const STATIC_PATHS = [
	"/",
	"/writing",
	"/notes",
	"/projects",
	"/friends",
	"/about",
] as const;

export async function GET(context: APIContext) {
	const origin = (context.site?.href ?? SITE.url).replace(/\/+$/, "");
	const posts = (await getPublishedPosts()).filter(
		(post) => !post.entry.data.repost,
	);
	const latestTs = posts.reduce(
		(max, post) => Math.max(max, post.published.getTime()),
		0,
	);
	const latestPostDate =
		latestTs > 0 ? new Date(latestTs).toISOString().slice(0, 10) : undefined;

	const entries: SitemapEntry[] = [
		...STATIC_PATHS.map((path) => ({
			path,
			lastmod: path === "/" || path === "/writing" ? latestPostDate : undefined,
		})),
		...posts.map((post) => ({
			path: post.url,
			lastmod: post.published.toISOString().slice(0, 10),
		})),
	];

	const urls = entries
		.map(({ path, lastmod }) => {
			const loc = `${origin}${path === "/" ? "/" : path}`;
			const mod = lastmod ? `<lastmod>${lastmod}</lastmod>` : "";

			return `\t<url><loc>${escapeHtml(loc)}</loc>${mod}</url>`;
		})
		.join("\n");

	const xml = [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
		urls,
		"</urlset>",
		"",
	].join("\n");

	return new Response(xml, {
		headers: { "Content-Type": "application/xml; charset=utf-8" },
	});
}
