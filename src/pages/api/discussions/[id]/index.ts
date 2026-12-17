import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";

import { isSameOrigin, readSessionUser } from "../../../../lib/auth";
import {
	deleteDiscussionById,
	findDiscussionMeta,
} from "../../../../lib/discussions-db";

export const prerender = false;

export const DELETE: APIRoute = async ({ params, request }) => {
	if (!isSameOrigin(request)) {
		return Response.json({ error: "Forbidden" }, { status: 403 });
	}

	const user = await readSessionUser(request, env.SESSION_SECRET);
	if (!user) {
		return Response.json({ error: "Sign in required" }, { status: 401 });
	}

	const id = params.id?.trim();
	if (!id) {
		return Response.json({ error: "Missing id" }, { status: 400 });
	}

	const meta = await findDiscussionMeta(env.DB, id);
	if (!meta) {
		return Response.json({ error: "Not found" }, { status: 404 });
	}
	if (meta.authorId !== user.id && !user.isAdmin) {
		return Response.json({ error: "Forbidden" }, { status: 403 });
	}

	await deleteDiscussionById(env.DB, id);

	return Response.json(
		{ ok: true },
		{ headers: { "Cache-Control": "no-store" } },
	);
};
