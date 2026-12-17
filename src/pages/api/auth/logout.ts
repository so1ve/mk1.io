import type { APIRoute } from "astro";

import { clearSessionCookie, isSameOrigin } from "../../../lib/auth";

export const prerender = false;

export const POST: APIRoute = ({ request, url }) => {
	if (!isSameOrigin(request)) {
		return Response.json({ error: "Forbidden" }, { status: 403 });
	}
	const secure = url.protocol === "https:";

	return Response.json(
		{ ok: true },
		{
			headers: {
				"Set-Cookie": clearSessionCookie(secure),
				"Cache-Control": "no-store",
			},
		},
	);
};
