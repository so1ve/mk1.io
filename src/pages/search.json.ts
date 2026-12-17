import { render } from "astro:content";

import { FEATURED_PROJECTS, OTHER_WORK } from "../data/projects";
import { formatDate } from "../lib/format";
import { getPublishedPosts } from "../lib/posts";
import type { SearchItem } from "../lib/search";
import { extractMarkdownSections } from "../lib/search";

export async function GET() {
	const posts = await getPublishedPosts();

	const postItems: SearchItem[] = await Promise.all(
		posts.map(async (post) => {
			const { headings } = await render(post.entry);
			const sections = extractMarkdownSections(post.entry.body, headings);

			return {
				kind: "post" as const,
				title: post.title,
				summary: post.excerpt,
				meta: post.subcategory
					? `${post.category} / ${post.subcategory}`
					: post.category,
				date: formatDate(post.published),
				url: post.url,
				sections,
			};
		}),
	);

	const seenUrls = new Set<string>();
	const projectItems: SearchItem[] = [
		...FEATURED_PROJECTS.map((repo) => {
			seenUrls.add(repo.url);

			return {
				kind: "project" as const,
				title: `${repo.owner}/${repo.name}`,
				summary: repo.description,
				meta: repo.language,
				url: repo.url,
			};
		}),
		...OTHER_WORK.filter((item) => !seenUrls.has(item.url)).map((item) => ({
			kind: "project" as const,
			title: item.name,
			summary: item.note,
			meta: item.tag,
			url: item.url,
		})),
	];

	return new Response(JSON.stringify([...postItems, ...projectItems]), {
		headers: { "Content-Type": "application/json; charset=utf-8" },
	});
}
