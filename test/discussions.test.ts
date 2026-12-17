import { describe, expect, it } from "vitest";

import {
	createOAuthStateCookie,
	createSessionCookie,
	isSameOrigin,
	readOAuthStateCookie,
	readSessionUser,
	sanitizeNextPath,
} from "../src/lib/auth";
import { renderCommentMarkdown } from "../src/lib/comment-markdown";
import { findAnchorOffset } from "../src/lib/text-anchor";

describe("auth session cookies", () => {
	it("signs and verifies session cookies and rejects tampering", async () => {
		const secret = "test-session-secret-0123456789";
		const setCookie = await createSessionCookie(
			{
				id: 42,
				login: "so1ve",
				name: "Ray",
				avatar: "https://avatars.githubusercontent.com/u/42",
				url: "https://github.com/so1ve",
			},
			secret,
			true,
		);

		expect(setCookie).toContain("HttpOnly");
		expect(setCookie).toContain("SameSite=Lax");
		expect(setCookie).toContain("Secure");

		const cookiePair = setCookie.split(";")[0];
		const req = new Request("https://mk1.io/api/discussions", {
			headers: { cookie: cookiePair },
		});
		const user = await readSessionUser(req, secret);

		expect(user).toMatchObject({
			id: 42,
			login: "so1ve",
			isAdmin: true,
		});

		const tampered = new Request("https://mk1.io/api/discussions", {
			headers: { cookie: `${cookiePair}x` },
		});

		await expect(readSessionUser(tampered, secret)).resolves.toBeNull();
		await expect(readSessionUser(req, "wrong-secret")).resolves.toBeNull();
	});

	it("sanitizes next paths and enforces same-origin", () => {
		expect(sanitizeNextPath("/posts/firn#comments")).toBe(
			"/posts/firn#comments",
		);
		expect(sanitizeNextPath("https://evil.example")).toBe("/");
		expect(sanitizeNextPath("//evil.example")).toBe("/");
		expect(sanitizeNextPath("/ok\r\nSet-Cookie: bad")).toBe("/");

		const stateCookie = createOAuthStateCookie("abc123", "/about", true);
		const req = new Request("https://mk1.io/api/auth/github/callback", {
			headers: { cookie: stateCookie.split(";")[0] },
		});

		expect(readOAuthStateCookie(req)).toEqual({
			state: "abc123",
			next: "/about",
		});

		expect(
			isSameOrigin(
				new Request("https://mk1.io/api/discussions", {
					headers: { origin: "https://mk1.io" },
				}),
			),
		).toBeTruthy();
		expect(
			isSameOrigin(
				new Request("https://mk1.io/api/discussions", {
					headers: { origin: "https://evil.example" },
				}),
			),
		).toBeFalsy();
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
