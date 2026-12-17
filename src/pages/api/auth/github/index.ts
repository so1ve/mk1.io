import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";

import { SITE } from "../../../../data/site";
import {
	createOAuthState,
	createOAuthStateCookie,
	sanitizeNextPath,
} from "../../../../lib/auth";

export const prerender = false;

export const GET: APIRoute = async ({ request, url }) => {
	const nextPath = sanitizeNextPath(url.searchParams.get("next"));
	const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";

	// Ensure OAuth state & session cookies are always bound to the canonical callback origin.
	if (!isLocal && url.origin !== SITE.url) {
		return Response.redirect(
			`${SITE.url}/api/auth/github?next=${encodeURIComponent(nextPath)}`,
			302,
		);
	}

	const clientId = env.GITHUB_CLIENT_ID?.trim();
	const sessionSecret = env.SESSION_SECRET?.trim();
	if (!clientId || !sessionSecret) {
		return Response.json(
			{ error: "GitHub OAuth is not configured" },
			{ status: 503 },
		);
	}

	const state = createOAuthState();
	const secure = url.protocol === "https:";
	const redirectUri = `${url.origin}/api/auth/github/callback`;
	const authorizeUrl = new URL("https://github.com/login/oauth/authorize");
	authorizeUrl.searchParams.set("client_id", clientId);
	authorizeUrl.searchParams.set("redirect_uri", redirectUri);
	authorizeUrl.searchParams.set("scope", "read:user");
	authorizeUrl.searchParams.set("state", state);

	const headers = new Headers({
		"Location": authorizeUrl.href,
		"Cache-Control": "no-store",
	});
	headers.append(
		"Set-Cookie",
		await createOAuthStateCookie(state, nextPath, sessionSecret, secure),
	);

	// Keep request referenced to satisfy lint while preserving handler clarity.
	void request.method;

	return new Response(null, { status: 302, headers });
};
