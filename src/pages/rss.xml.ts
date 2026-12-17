import rss from "@astrojs/rss";
import type { APIContext } from "astro";

import { SITE } from "../data/site";
import { getPublishedPosts } from "../lib/posts";

export async function GET(context: APIContext) {
	const posts = await getPublishedPosts();

	return rss({
		title: `${SITE.name}'s Writing`,
		description: SITE.description,
		site: context.site ?? SITE.url,
		items: posts.map((post) => ({
			title: post.title,
			pubDate: post.published,
			description: post.excerpt,
			link: post.url,
			categories: post.subcategory
				? [post.category, post.subcategory]
				: [post.category],
		})),
	});
}
