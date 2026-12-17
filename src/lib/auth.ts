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

const SESSION_COOKIE = "mk_session";
const OAUTH_STATE_COOKIE = "mk_oauth_state";
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const OAUTH_STATE_TTL_SECONDS = 10 * 60;

const enc = new TextEncoder();
const dec = new TextDecoder();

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
	if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
		return "/";
	}
	if (/[\r\n]/.test(trimmed)) {
		return "/";
	}

	return trimmed;
}

export function isSameOrigin(request: Request): boolean {
	const origin = request.headers.get("origin");
	if (!origin) {
		return true;
	}
	try {
		return new URL(origin).origin === new URL(request.url).origin;
	} catch {
		return false;
	}
}

export const isAdminLogin = (login: string): boolean =>
	login.toLowerCase() === SITE.githubUser.toLowerCase();

export async function createSessionCookie(
	user: Omit<SessionUser, "isAdmin">,
	secret: string,
	secure: boolean,
): Promise<string> {
	const payload: SessionPayload = {
		...user,
		exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
	};
	const body = toBase64Url(enc.encode(JSON.stringify(payload)));
	const key = await importHmacKey(secret);
	const sig = new Uint8Array(
		await crypto.subtle.sign("HMAC", key, enc.encode(body)),
	);
	const token = `${body}.${toBase64Url(sig)}`;

	return formatCookie(SESSION_COOKIE, token, SESSION_TTL_SECONDS, secure);
}

export const clearSessionCookie = (secure: boolean): string =>
	formatCookie(SESSION_COOKIE, "", 0, secure);

export async function readSessionUser(
	request: Request,
	secret: string | undefined,
): Promise<SessionUser | null> {
	if (!secret) {
		return null;
	}
	const token = parseCookies(request).get(SESSION_COOKIE);
	if (!token) {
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
		const key = await importHmacKey(secret);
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
		const payload = JSON.parse(
			dec.decode(jsonBytes),
		) as Partial<SessionPayload>;
		if (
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
			isAdmin: isAdminLogin(payload.login),
		};
	} catch {
		return null;
	}
}

export function createOAuthState(): string {
	const bytes = new Uint8Array(16);
	crypto.getRandomValues(bytes);

	return toBase64Url(bytes);
}

export function createOAuthStateCookie(
	state: string,
	nextPath: string,
	secure: boolean,
): string {
	const value = toBase64Url(
		enc.encode(JSON.stringify({ state, next: nextPath })),
	);

	return formatCookie(
		OAUTH_STATE_COOKIE,
		value,
		OAUTH_STATE_TTL_SECONDS,
		secure,
	);
}

export const clearOAuthStateCookie = (secure: boolean): string =>
	formatCookie(OAUTH_STATE_COOKIE, "", 0, secure);

export function readOAuthStateCookie(
	request: Request,
): { state: string; next: string } | null {
	const raw = parseCookies(request).get(OAUTH_STATE_COOKIE);
	if (!raw) {
		return null;
	}
	const bytes = fromBase64Url(raw);
	if (!bytes) {
		return null;
	}
	try {
		const parsed = JSON.parse(dec.decode(bytes)) as {
			state?: unknown;
			next?: unknown;
		};
		if (typeof parsed.state !== "string" || !parsed.state) {
			return null;
		}

		return {
			state: parsed.state,
			next: sanitizeNextPath(
				typeof parsed.next === "string" ? parsed.next : "/",
			),
		};
	} catch {
		return null;
	}
}
