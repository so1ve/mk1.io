import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { SITE } from "../src/data/site";
import {
	createOAuthStateCookie,
	createSessionCookie,
	isSameOrigin,
	readOAuthStateCookie,
	readSessionUser,
	sanitizeNextPath,
} from "../src/lib/auth";
import { renderCommentMarkdown } from "../src/lib/comment-markdown";
import { normalizePageKey } from "../src/lib/discussions-db";
import { findAnchorOffset } from "../src/lib/text-anchor";

const SECRET = "test-session-secret-0123456789";

describe("auth session cookies", () => {
	it("signs and verifies __Host- session cookies, binds admin by immutable id, and rejects tampering", async () => {
		const setCookie = await createSessionCookie(
			{
				id: SITE.githubUserId,
				login: "so1ve",
				name: "Ray",
				avatar: "https://avatars.githubusercontent.com/u/58381667",
				url: "https://github.com/so1ve",
			},
			` ${SECRET}\n`,
			true,
		);

		expect(setCookie).toContain("__Host-mk_session=");
		expect(setCookie).toContain("HttpOnly");
		expect(setCookie).toContain("SameSite=Lax");
		expect(setCookie).toContain("Secure");

		const cookiePair = setCookie.split(";")[0];
		const req = new Request("https://mk1.io/api/discussions", {
			headers: { cookie: cookiePair },
		});
		const user = await readSessionUser(req, SECRET);

		expect(user).toMatchObject({
			id: SITE.githubUserId,
			login: "so1ve",
			isAdmin: true,
		});

		// A different GitHub account with the same login must not get admin rights.
		const spoofedCookie = await createSessionCookie(
			{
				id: 999_999,
				login: "so1ve",
				name: "Impostor",
				avatar: "",
				url: "https://github.com/so1ve",
			},
			SECRET,
			true,
		);
		const spoofedReq = new Request("https://mk1.io/api/discussions", {
			headers: { cookie: spoofedCookie.split(";")[0] },
		});

		await expect(readSessionUser(spoofedReq, SECRET)).resolves.toMatchObject({
			id: 999_999,
			isAdmin: false,
		});

		// Unprefixed cookie tossed from a sibling subdomain must be ignored on HTTPS.
		const tossedReq = new Request("https://mk1.io/api/discussions", {
			headers: { cookie: cookiePair.replace("__Host-", "") },
		});

		await expect(readSessionUser(tossedReq, SECRET)).resolves.toBeNull();

		const tampered = new Request("https://mk1.io/api/discussions", {
			headers: { cookie: `${cookiePair}x` },
		});

		await expect(readSessionUser(tampered, SECRET)).resolves.toBeNull();
		await expect(readSessionUser(req, "wrong-secret")).resolves.toBeNull();
	});

	it("sanitizes next paths against open redirects and signs OAuth state cookies", async () => {
		expect(sanitizeNextPath("/writing/firn#comments")).toBe(
			"/writing/firn#comments",
		);
		expect(sanitizeNextPath("/writing?cat=Linux")).toBe("/writing?cat=Linux");
		expect(sanitizeNextPath("https://evil.example")).toBe("/");
		expect(sanitizeNextPath("//evil.example")).toBe("/");
		expect(sanitizeNextPath("/\\evil.example")).toBe("/");
		expect(sanitizeNextPath("/\t/evil.example")).toBe("/");
		expect(sanitizeNextPath("/ok\r\nSet-Cookie: bad")).toBe("/");

		const stateCookie = await createOAuthStateCookie(
			"abc123",
			"/about",
			SECRET,
			true,
		);

		expect(stateCookie).toContain("__Host-mk_oauth_state=");

		const req = new Request("https://mk1.io/api/auth/github/callback", {
			headers: { cookie: stateCookie.split(";")[0] },
		});

		await expect(readOAuthStateCookie(req, SECRET)).resolves.toEqual({
			state: "abc123",
			next: "/about",
		});

		// Reject tampered or unsigned state cookies.
		const forged = new Request("https://mk1.io/api/auth/github/callback", {
			headers: {
				cookie: `__Host-mk_oauth_state=${btoa(JSON.stringify({ state: "abc123", next: "/" }))}`,
			},
		});

		await expect(readOAuthStateCookie(forged, SECRET)).resolves.toBeNull();
		await expect(readOAuthStateCookie(req, "wrong-secret")).resolves.toBeNull();
	});

	it("enforces fail-closed same-origin checks", () => {
		expect(
			isSameOrigin(
				new Request("https://mk1.io/api/discussions", {
					headers: {
						"origin": "https://mk1.io",
						"sec-fetch-site": "same-origin",
					},
				}),
			),
		).toBeTruthy();
		expect(
			isSameOrigin(
				new Request("https://mk1.io/api/discussions", {
					headers: { referer: "https://mk1.io/writing/firn" },
				}),
			),
		).toBeTruthy();
		expect(
			isSameOrigin(new Request("https://mk1.io/api/discussions")),
		).toBeFalsy();
		expect(
			isSameOrigin(
				new Request("https://mk1.io/api/discussions", {
					headers: { origin: "null" },
				}),
			),
		).toBeFalsy();
		expect(
			isSameOrigin(
				new Request("https://mk1.io/api/discussions", {
					headers: {
						"origin": "https://mk1.io",
						"sec-fetch-site": "cross-site",
					},
				}),
			),
		).toBeFalsy();
		expect(
			isSameOrigin(
				new Request("https://mk1.io/api/discussions", {
					headers: { origin: "https://evil.example" },
				}),
			),
		).toBeFalsy();
	});

	it("rejects malformed page keys", () => {
		expect(normalizePageKey("/writing/firn/")).toBe("/writing/firn");
		expect(normalizePageKey("/about")).toBe("/about");
		expect(normalizePageKey("//evil.example")).toBeNull();
		expect(normalizePageKey("/writing/firn?x=1")).toBeNull();
		expect(normalizePageKey("/writing/firn#top")).toBeNull();
		expect(normalizePageKey("/writing/../secret")).toBeNull();
		expect(normalizePageKey("/writing/firn\ninjected")).toBeNull();
	});
});

describe("renderCommentMarkdown", () => {
	it("renders basic Markdown and escapes untrusted HTML and javascript URLs", () => {
		const html = renderCommentMarkdown(
			[
				"Hello **world** with `<span>` and [link](https://mk1.io) and [bad](javascript:alert(1))",
				"",
				"> quoted *line*",
				"",
				"```ts",
				"const x = a < b && c > d;",
				"```",
				"",
				"<script>alert(1)</script>",
			].join("\n"),
		);

		expect(html).toContain("<strong>world</strong>");
		expect(html).toContain("<code>&lt;span&gt;</code>");
		expect(html).toContain('href="https://mk1.io/"');
		expect(html).not.toContain("javascript:");
		expect(html).toContain(
			"<blockquote><p>quoted <em>line</em></p></blockquote>",
		);
		expect(html).toContain(
			"<pre><code>const x = a &lt; b &amp;&amp; c &gt; d;</code></pre>",
		);
		expect(html).not.toContain("<script>");
		expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
	});

	it("keeps URLs intact under emphasis and prevents nested anchor tags", () => {
		const html = renderCommentMarkdown(
			"See https://example.com/**a**/~~b~~ and [visit https://a.example](https://b.example) with [`code` **bold**](https://mk1.io)",
		);

		expect(html).toContain('href="https://example.com/**a**/~~b~~"');
		expect(html).not.toContain("<strong>a</strong>");
		expect(html).not.toContain("<del>b</del>");
		expect(html).toContain(
			'<a href="https://b.example/" target="_blank" rel="noopener nofollow">visit https://a.example</a>',
		);
		expect(html).toContain(
			'<a href="https://mk1.io/" target="_blank" rel="noopener nofollow"><code>code</code> <strong>bold</strong></a>',
		);
	});
});

describe("findAnchorOffset", () => {
	it("disambiguates repeated phrases using prefix and suffix context", () => {
		const doc =
			"First apple pie tastes great. Later, another apple pie sits on the table.";
		const first = doc.indexOf("apple pie");
		const second = doc.lastIndexOf("apple pie");

		expect(findAnchorOffset(doc, "apple pie", "First ", " tastes")).toBe(first);
		expect(findAnchorOffset(doc, "apple pie", "another ", " sits")).toBe(
			second,
		);
		expect(findAnchorOffset(doc, "not present", "", "")).toBe(-1);
	});
});

describe("security headers", () => {
	it("keeps the CSP inline script hash synced with BaseLayout.astro", () => {
		const root = resolve(import.meta.dirname, "..");
		const layout = readFileSync(
			resolve(root, "src/layouts/BaseLayout.astro"),
			"utf8",
		);
		const match = /<script is:inline>([\s\S]*?)<\/script>/.exec(layout);

		expect(match?.[1]).toBeTruthy();

		const expectedHash = `'sha256-${createHash("sha256")
			.update(match![1], "utf8")
			.digest("base64")}'`;

		const headersFile = readFileSync(resolve(root, "public/_headers"), "utf8");
		const middlewareFile = readFileSync(
			resolve(root, "src/middleware.ts"),
			"utf8",
		);

		expect(headersFile).toContain(expectedHash);
		expect(middlewareFile).toContain(expectedHash);
	});
});
