import { SITE } from "../data/site";

export interface SessionUser {
	id: number;
	login: string;
	name: string;
	avatar: string;
	url: string;
	isAdmin: boolean;
}

interface SessionPayload {
	id: number;
	login: string;
	name: string;
	avatar: string;
	url: string;
	exp: number;
}

interface OAuthStatePayload {
	state: string;
	next: string;
	exp: number;
}

const SESSION_COOKIE_BASE = "mk_session";
const OAUTH_STATE_COOKIE_BASE = "mk_oauth_state";
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const OAUTH_STATE_TTL_SECONDS = 10 * 60;

const enc = new TextEncoder();
const dec = new TextDecoder();

const cookieName = (base: string, secure: boolean): string =>
	secure ? `__Host-${base}` : base;

function isSecureRequest(request: Request): boolean {
	try {
		return new URL(request.url).protocol === "https:";
	} catch {
		return true;
	}
}

function toBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (const b of bytes) {
		binary += String.fromCharCode(b);
	}

	return btoa(binary)
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replace(/=+$/, "");
}

function fromBase64Url(input: string): Uint8Array<ArrayBuffer> | null {
	if (!/^[\w-]+$/.test(input)) {
		return null;
	}
	const padded =
		input.replaceAll("-", "+").replaceAll("_", "/") +
		"=".repeat((4 - (input.length % 4)) % 4);
	try {
		const binary = atob(padded);
		const out = new Uint8Array(new ArrayBuffer(binary.length));
		for (let i = 0; i < binary.length; i++) {
			out[i] = binary.charCodeAt(i);
		}

		return out;
	} catch {
		return null;
	}
}

const importHmacKey = async (secret: string): Promise<CryptoKey> =>
	crypto.subtle.importKey(
		"raw",
		enc.encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign", "verify"],
	);

export function parseCookies(request: Request): Map<string, string> {
	const header = request.headers.get("cookie") ?? "";
	const cookies = new Map<string, string>();
	for (const part of header.split(";")) {
		const eq = part.indexOf("=");
		if (eq === -1) {
			continue;
		}
		const name = part.slice(0, eq).trim();
		const value = part.slice(eq + 1).trim();
		if (name) {
			cookies.set(name, value);
		}
	}

	return cookies;
}

function formatCookie(
	name: string,
	value: string,
	maxAge: number,
	secure: boolean,
): string {
	const parts = [
		`${name}=${value}`,
		"Path=/",
		"HttpOnly",
		"SameSite=Lax",
		`Max-Age=${maxAge}`,
	];
	if (secure) {
		parts.push("Secure");
	}

	return parts.join("; ");
}

export function sanitizeNextPath(raw: string | null | undefined): string {
	if (!raw) {
		return "/";
	}
	const trimmed = raw.trim();
	if (
		!trimmed.startsWith("/") ||
		trimmed.startsWith("//") ||
		// eslint-disable-next-line no-control-regex
		/[\u0000-\u001F\u007F\\]/.test(trimmed)
	) {
		return "/";
	}
	try {
		const resolved = new URL(trimmed, SITE.url);
		if (resolved.origin !== SITE.url) {
			return "/";
		}

		return `${resolved.pathname}${resolved.search}${resolved.hash}`;
	} catch {
		return "/";
	}
}

export function isSameOrigin(request: Request): boolean {
	const fetchSite = request.headers.get("sec-fetch-site");
	if (fetchSite && fetchSite !== "same-origin") {
		return false;
	}

	let expectedOrigin: string;
	try {
		expectedOrigin = new URL(request.url).origin;
	} catch {
		return false;
	}

	const origin = request.headers.get("origin");
	if (origin) {
		try {
			return new URL(origin).origin === expectedOrigin;
		} catch {
			return false;
		}
	}

	const referer = request.headers.get("referer");
	if (referer) {
		try {
			return new URL(referer).origin === expectedOrigin;
		} catch {
			return false;
		}
	}

	return false;
}

export const isAdminUser = (id: number): boolean => id === SITE.githubUserId;

async function signPayload(
	payload: SessionPayload | OAuthStatePayload,
	secret: string,
): Promise<string> {
	const trimmedSecret = secret.trim();
	const body = toBase64Url(enc.encode(JSON.stringify(payload)));
	const key = await importHmacKey(trimmedSecret);
	const sig = new Uint8Array(
		await crypto.subtle.sign("HMAC", key, enc.encode(body)),
	);

	return `${body}.${toBase64Url(sig)}`;
}

async function verifyPayload<T>(
	token: string | undefined,
	secret: string | undefined,
): Promise<T | null> {
	const trimmedSecret = secret?.trim();
	if (!trimmedSecret || !token) {
		return null;
	}
	const dot = token.indexOf(".");
	if (dot <= 0 || dot === token.length - 1) {
		return null;
	}
	const body = token.slice(0, dot);
	const sigBytes = fromBase64Url(token.slice(dot + 1));
	if (!sigBytes) {
		return null;
	}

	try {
		const key = await importHmacKey(trimmedSecret);
		const valid = await crypto.subtle.verify(
			"HMAC",
			key,
			sigBytes,
			enc.encode(body),
		);
		if (!valid) {
			return null;
		}
		const jsonBytes = fromBase64Url(body);
		if (!jsonBytes) {
			return null;
		}

		return JSON.parse(dec.decode(jsonBytes)) as T;
	} catch {
		return null;
	}
}

export async function createSessionCookie(
	user: Omit<SessionUser, "isAdmin">,
	secret: string,
	secure: boolean,
): Promise<string> {
	const payload: SessionPayload = {
		...user,
		exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
	};
	const token = await signPayload(payload, secret);

	return formatCookie(
		cookieName(SESSION_COOKIE_BASE, secure),
		token,
		SESSION_TTL_SECONDS,
		secure,
	);
}

export const clearSessionCookie = (secure: boolean): string =>
	formatCookie(cookieName(SESSION_COOKIE_BASE, secure), "", 0, secure);

export async function readSessionUser(
	request: Request,
	secret: string | undefined,
): Promise<SessionUser | null> {
	const token = parseCookies(request).get(
		cookieName(SESSION_COOKIE_BASE, isSecureRequest(request)),
	);
	const payload = await verifyPayload<Partial<SessionPayload>>(token, secret);
	if (
		!payload ||
		typeof payload.id !== "number" ||
		typeof payload.login !== "string" ||
		typeof payload.exp !== "number" ||
		payload.exp < Math.floor(Date.now() / 1000)
	) {
		return null;
	}

	return {
		id: payload.id,
		login: payload.login,
		name: typeof payload.name === "string" ? payload.name : payload.login,
		avatar: typeof payload.avatar === "string" ? payload.avatar : "",
		url:
			typeof payload.url === "string"
				? payload.url
				: `https://github.com/${payload.login}`,
		isAdmin: isAdminUser(payload.id),
	};
}

export function createOAuthState(): string {
	const bytes = new Uint8Array(16);
	crypto.getRandomValues(bytes);

	return toBase64Url(bytes);
}

export async function createOAuthStateCookie(
	state: string,
	nextPath: string,
	secret: string,
	secure: boolean,
): Promise<string> {
	const payload: OAuthStatePayload = {
		state,
		next: sanitizeNextPath(nextPath),
		exp: Math.floor(Date.now() / 1000) + OAUTH_STATE_TTL_SECONDS,
	};
	const token = await signPayload(payload, secret);

	return formatCookie(
		cookieName(OAUTH_STATE_COOKIE_BASE, secure),
		token,
		OAUTH_STATE_TTL_SECONDS,
		secure,
	);
}

export const clearOAuthStateCookie = (secure: boolean): string =>
	formatCookie(cookieName(OAUTH_STATE_COOKIE_BASE, secure), "", 0, secure);

export async function readOAuthStateCookie(
	request: Request,
	secret: string | undefined,
): Promise<{ state: string; next: string } | null> {
	const token = parseCookies(request).get(
		cookieName(OAUTH_STATE_COOKIE_BASE, isSecureRequest(request)),
	);
	const parsed = await verifyPayload<Partial<OAuthStatePayload>>(token, secret);
	if (
		!parsed ||
		typeof parsed.state !== "string" ||
		!parsed.state ||
		typeof parsed.exp !== "number" ||
		parsed.exp < Math.floor(Date.now() / 1000)
	) {
		return null;
	}

	return {
		state: parsed.state,
		next: sanitizeNextPath(typeof parsed.next === "string" ? parsed.next : "/"),
	};
}
