import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";

import { isSameOrigin, readSessionUser } from "../../../../lib/auth";
import {
	consumeRateLimit,
	findDiscussionMeta,
	toggleReaction,
} from "../../../../lib/discussions-db";

export const prerender = false;

const REACT_RATE_LIMIT_MAX = 30;
const REACT_RATE_LIMIT_WINDOW_SEC = 60;

export const POST: APIRoute = async ({ params, request }) => {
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

	if (!user.isAdmin) {
		const allowed = await consumeRateLimit(
			env.DB,
			`react:${user.id}`,
			REACT_RATE_LIMIT_MAX,
			REACT_RATE_LIMIT_WINDOW_SEC,
		);
		if (!allowed) {
			return Response.json(
				{ error: "Too many reactions, please wait a moment" },
				{ status: 429 },
			);
		}
	}

	const meta = await findDiscussionMeta(env.DB, id);
	if (!meta) {
		return Response.json({ error: "Not found" }, { status: 404 });
	}

	const result = await toggleReaction(env.DB, id, user.id);

	return Response.json(result, { headers: { "Cache-Control": "no-store" } });
};
