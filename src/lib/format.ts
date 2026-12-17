const FULL_DATE = new Intl.DateTimeFormat("en-US", {
	month: "short",
	day: "numeric",
	year: "numeric",
	timeZone: "UTC",
});

const SHORT_DATE = new Intl.DateTimeFormat("en-US", {
	month: "short",
	day: "numeric",
	timeZone: "UTC",
});

const MONTH_SHORT = new Intl.DateTimeFormat("en-US", {
	month: "short",
	timeZone: "UTC",
});

export function formatDate(date: Date | string): string {
	const d = typeof date === "string" ? new Date(date) : date;

	return FULL_DATE.format(d);
}

export function formatShortDate(date: Date | string): string {
	const d = typeof date === "string" ? new Date(date) : date;

	return SHORT_DATE.format(d);
}

export function formatCompactNumber(value: number): string {
	if (value >= 1000) {
		const k = value / 1000;

		return `${k >= 10 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, "")}k`;
	}

	return String(value);
}

export function formatNoteParts(unixSeconds: number) {
	// Format in Asia/Shanghai (CST, UTC+8) matching Ray's Beijing timezone.
	const shifted = new Date((unixSeconds + 8 * 3600) * 1000);
	const year = shifted.getUTCFullYear();
	const monthNum = String(shifted.getUTCMonth() + 1).padStart(2, "0");
	const dayNum = shifted.getUTCDate();
	const mon = MONTH_SHORT.format(shifted);
	const hh = String(shifted.getUTCHours()).padStart(2, "0");
	const mm = String(shifted.getUTCMinutes()).padStart(2, "0");

	return {
		monthKey: `${year}-${monthNum}`,
		monthLabel: `${mon} ${year}`,
		ghost: monthNum,
		dayLabel: `${mon} ${dayNum}`,
		timeLabel: `${hh}:${mm}`,
		iso: new Date(unixSeconds * 1000).toISOString(),
	};
}

export const normalizeTag = (raw: string): string =>
	raw
		.replace(/^#/, "")
		.trim()
		.replace(/[A-Z]+/g, (m) => m.toLowerCase());

export function parseHttpUrl(
	raw: unknown,
	allowBareHost = false,
): string | null {
	if (typeof raw !== "string") {
		return null;
	}
	const trimmed = raw.trim();
	if (!trimmed) {
		return null;
	}
	const candidate =
		allowBareHost && !/^https?:\/\//i.test(trimmed)
			? `https://${trimmed}`
			: trimmed;
	try {
		const url = new URL(candidate);
		if (url.protocol !== "http:" && url.protocol !== "https:") {
			return null;
		}

		return url.href;
	} catch {
		return null;
	}
}

export function formatHost(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, "");
	} catch {
		return url;
	}
}

export const escapeHtml = (text: string): string =>
	text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");

/** Renders backtick-wrapped inline code spans safely in short lead strings. */
export const renderInlineCodeHtml = (text: string): string =>
	escapeHtml(text).replace(
		/`([^`]+)`/g,
		(_, code: string) => `<code>${code}</code>`,
	);

export const stripInlineMarkdown = (text: string): string =>
	text
		.replaceAll(/```[\s\S]*?```/g, " ")
		.replaceAll(/!\[[^\]]*\]\([^)]*\)/g, " ")
		.replaceAll(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replaceAll(/<[^>]+>/g, " ")
		.replaceAll(/[`*_~#>]/g, "")
		.replaceAll(/\s+/g, " ")
		.trim();
