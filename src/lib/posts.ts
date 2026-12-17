import type { CollectionEntry } from "astro:content";
import { getCollection } from "astro:content";

import { stripInlineMarkdown } from "./format";

export type PostEntry = CollectionEntry<"posts">;

export interface PostSummary {
	entry: PostEntry;
	slug: string;
	url: string;
	title: string;
	published: Date;
	year: number;
	category: string;
	subcategory: string | null;
	description: string | null;
	excerpt: string;
	discussionTerm: string;
}

function deriveExcerpt(body: string | undefined, maxLen = 135): string {
	if (!body) {
		return "";
	}
	const lines = body
		.replaceAll(/```[\s\S]*?```/g, "")
		.split("\n")
		.map((l) => l.trim())
		.filter(
			(l) =>
				l.length > 0 &&
				!l.startsWith("#") &&
				!l.startsWith("!") &&
				!l.startsWith("---") &&
				!l.startsWith(">"),
		);
	const plain = stripInlineMarkdown(lines.slice(0, 2).join(" "));
	if (plain.length <= maxLen) {
		return plain;
	}

	return `${plain.slice(0, maxLen).trimEnd()}…`;
}

export const postDiscussionTerm = (entry: PostEntry): string =>
	entry.data.discussionTerm ?? entry.data.legacyPath ?? `posts/${entry.id}`;

export async function getPublishedPosts(): Promise<PostSummary[]> {
	const entries = await getCollection("posts", ({ data }) => !data.draft);

	return entries
		.sort((a, b) => {
			if (a.data.pinned !== b.data.pinned) {
				return a.data.pinned ? -1 : 1;
			}

			return b.data.published.getTime() - a.data.published.getTime();
		})
		.map((entry) => {
			const slug = entry.id.replace(/\.md$/, "");
			const trimmedDesc = entry.data.description?.trim();
			const description =
				trimmedDesc && trimmedDesc.length > 0 ? trimmedDesc : null;

			return {
				entry,
				slug,
				url: `/posts/${slug}`,
				title: entry.data.title,
				published: entry.data.published,
				year: entry.data.published.getUTCFullYear(),
				category: entry.data.category,
				subcategory: entry.data.subcategory ?? null,
				description,
				excerpt: description
					? stripInlineMarkdown(description)
					: deriveExcerpt(entry.body),
				discussionTerm: postDiscussionTerm(entry),
			};
		});
}

export function collectCategoryTree(posts: PostSummary[]) {
	const catCounts = new Map<string, number>();
	const subsByCat = new Map<string, Map<string, number>>();

	for (const post of posts) {
		catCounts.set(post.category, (catCounts.get(post.category) ?? 0) + 1);
		if (post.subcategory) {
			let subMap = subsByCat.get(post.category);
			if (!subMap) {
				subMap = new Map();
				subsByCat.set(post.category, subMap);
			}
			subMap.set(post.subcategory, (subMap.get(post.subcategory) ?? 0) + 1);
		}
	}

	const categories = [...catCounts.entries()]
		.sort((a, b) => b[1] - a[1])
		.map(([name, count]) => ({
			name,
			count,
			subcategories: [...(subsByCat.get(name)?.entries() ?? [])].map(
				([subName, subCount]) => ({ name: subName, count: subCount }),
			),
		}));

	return categories;
}
