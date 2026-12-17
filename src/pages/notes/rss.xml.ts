import rss from "@astrojs/rss";
import type { APIContext } from "astro";
import { env } from "cloudflare:workers";

import { SITE } from "../../data/site";
import type { NoteRecord } from "../../lib/notes-db";
import { listNotes } from "../../lib/notes-db";

export const prerender = false;

export async function GET(context: APIContext) {
	let notes: NoteRecord[] = [];
	try {
		notes = await listNotes(env.DB, 50);
	} catch (error) {
		console.error(
			JSON.stringify({ event: "notes_rss_failed", error: String(error) }),
		);
	}

	return rss({
		title: `${SITE.name}'s Notes`,
		description: "Short notes, snippets, and field observations.",
		site: context.site ?? SITE.url,
		items: notes.map((note) => {
			const firstLine = note.bodyText.split("\n")[0]?.trim() || note.id;
			const title =
				firstLine.length > 72
					? `${firstLine.slice(0, 72).trimEnd()}…`
					: firstLine;

			return {
				title,
				pubDate: new Date(note.createdAt * 1000),
				description: note.bodyText,
				content: note.bodyHtml,
				link: `/notes#note-${note.id}`,
				categories: note.tags,
			};
		}),
	});
}
