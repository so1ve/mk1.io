import { glob } from "astro/loaders";
import { z } from "astro/zod";
import { defineCollection } from "astro:content";

const writing = defineCollection({
	loader: glob({ pattern: "**/*.md", base: "./src/content/writing" }),
	schema: z.object({
		title: z.string(),
		description: z.string().optional(),
		published: z.coerce.date(),
		updated: z.coerce.date().optional(),
		category: z.string(),
		subcategory: z.string().optional(),
		draft: z.boolean().default(false),
		pinned: z.boolean().default(false),
		legacyPath: z.string().optional(),
		discussionTerm: z.string().optional(),
		repost: z
			.object({
				url: z.url().optional(),
				title: z.string().optional(),
				author: z.string(),
				published: z.coerce.date().optional(),
			})
			.optional(),
	}),
});

export const collections = { writing };
