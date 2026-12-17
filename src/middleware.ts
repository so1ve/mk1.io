import { defineMiddleware } from "astro:middleware";

export const CONTENT_SECURITY_POLICY =
	"default-src 'self'; script-src 'self' 'sha256-4UiRs0+Qs/HPgwWE19daJ76qZciVdkcIHwznqc0FbJU='; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

export const onRequest = defineMiddleware(async (_context, next) => {
	const response = await next();
	const headers = new Headers(response.headers);
	headers.set("X-Content-Type-Options", "nosniff");
	headers.set("X-Frame-Options", "DENY");
	headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
	if (import.meta.env.PROD && !headers.has("Content-Security-Policy")) {
		headers.set("Content-Security-Policy", CONTENT_SECURITY_POLICY);
	}

	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
});
