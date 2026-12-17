import { OTHER_WORK } from "../data/projects";
import { formatDate } from "../lib/format";
import { fetchPinnedProjects } from "../lib/github";
import { getPublishedPosts } from "../lib/posts";

export async function GET() {
	const [posts, pinned] = await Promise.all([
		getPublishedPosts(),
		fetchPinnedProjects(),
	]);

	const seenUrls = new Set<string>();
	const items = [
		...posts.map((post) => ({
			kind: "post" as const,
			title: post.title,
			summary: post.excerpt,
			meta: post.subcategory
				? `${post.category} / ${post.subcategory}`
				: post.category,
			date: formatDate(post.published),
			url: post.url,
			search:
				`${post.title} ${post.category} ${post.subcategory ?? ""} ${post.excerpt}`.toLowerCase(),
		})),
		...pinned.map((repo) => {
			seenUrls.add(repo.url);

			return {
				kind: "project" as const,
				title: `${repo.owner}/${repo.name}`,
				summary: repo.description,
				meta: repo.language ?? "Project",
				url: repo.url,
				search:
					`${repo.owner}/${repo.name} ${repo.description} ${repo.language ?? ""}`.toLowerCase(),
			};
		}),
		...OTHER_WORK.filter((item) => !seenUrls.has(item.url)).map((item) => ({
			kind: "project" as const,
			title: item.name,
			summary: item.note,
			meta: item.tag,
			url: item.url,
			search: `${item.name} ${item.tag} ${item.note}`.toLowerCase(),
		})),
	];

	return new Response(JSON.stringify(items), {
		headers: { "Content-Type": "application/json; charset=utf-8" },
	});
}
