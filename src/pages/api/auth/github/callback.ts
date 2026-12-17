import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";

import {
	clearOAuthStateCookie,
	createSessionCookie,
	readOAuthStateCookie,
} from "../../../../lib/auth";
import { parseHttpUrl } from "../../../../lib/format";
import { verifySecret } from "../../../../lib/telegram";

export const prerender = false;

interface GitHubTokenResponse {
	access_token?: string;
	error?: string;
}

interface GitHubUserResponse {
	id?: number;
	login?: string;
	name?: string | null;
	avatar_url?: string;
	html_url?: string;
}

export const GET: APIRoute = async ({ request, url }) => {
	const secure = url.protocol === "https:";
	const clearState = clearOAuthStateCookie(secure);

	const clientId = env.GITHUB_CLIENT_ID?.trim();
	const clientSecret = env.GITHUB_CLIENT_SECRET?.trim();
	const sessionSecret = env.SESSION_SECRET?.trim();
	if (!clientId || !clientSecret || !sessionSecret) {
		return Response.json(
			{ error: "GitHub OAuth is not configured" },
			{ status: 503 },
		);
	}

	const saved = await readOAuthStateCookie(request, sessionSecret);
	const code = url.searchParams.get("code");
	const returnedState = url.searchParams.get("state");

	if (!saved || !code || !(await verifySecret(returnedState, saved.state))) {
		return new Response(null, {
			status: 302,
			headers: [
				["Location", saved?.next ?? "/"],
				["Set-Cookie", clearState],
				["Cache-Control", "no-store"],
			],
		});
	}

	const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
		method: "POST",
		headers: {
			"Accept": "application/json",
			"Content-Type": "application/json",
			"User-Agent": "mk1.io",
		},
		body: JSON.stringify({
			client_id: clientId,
			client_secret: clientSecret,
			code,
			redirect_uri: `${url.origin}/api/auth/github/callback`,
		}),
		signal: AbortSignal.timeout(10_000),
	});
	if (!tokenRes.ok) {
		return Response.json(
			{ error: "GitHub token exchange failed" },
			{ status: 502 },
		);
	}

	const tokenData = await tokenRes.json<GitHubTokenResponse>();
	if (!tokenData.access_token) {
		return new Response(null, {
			status: 302,
			headers: [
				["Location", saved.next],
				["Set-Cookie", clearState],
				["Cache-Control", "no-store"],
			],
		});
	}

	const userRes = await fetch("https://api.github.com/user", {
		headers: {
			"Authorization": `Bearer ${tokenData.access_token}`,
			"Accept": "application/vnd.github+json",
			"User-Agent": "mk1.io",
		},
		signal: AbortSignal.timeout(10_000),
	});
	if (!userRes.ok) {
		return Response.json(
			{ error: "Failed to fetch GitHub profile" },
			{ status: 502 },
		);
	}

	const ghUser = await userRes.json<GitHubUserResponse>();
	if (typeof ghUser.id !== "number" || typeof ghUser.login !== "string") {
		return Response.json(
			{ error: "Invalid GitHub profile payload" },
			{ status: 502 },
		);
	}

	const displayName = ghUser.name?.trim();
	const safeAvatar = parseHttpUrl(ghUser.avatar_url) ?? "";
	const safeUrl =
		parseHttpUrl(ghUser.html_url) ??
		`https://github.com/${encodeURIComponent(ghUser.login)}`;
	const sessionCookie = await createSessionCookie(
		{
			id: ghUser.id,
			login: ghUser.login,
			name: displayName && displayName.length > 0 ? displayName : ghUser.login,
			avatar: safeAvatar,
			url: safeUrl,
		},
		sessionSecret,
		secure,
	);

	const headers = new Headers({
		"Location": saved.next,
		"Cache-Control": "no-store",
	});
	headers.append("Set-Cookie", clearState);
	headers.append("Set-Cookie", sessionCookie);

	return new Response(null, { status: 302, headers });
};
