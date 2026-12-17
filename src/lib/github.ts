import { FALLBACK_PINNED } from "../data/projects";
import { SITE } from "../data/site";

export interface ContributionDay {
	date: string;
	count: number;
	level: number;
}

export interface PinnedProject {
	owner: string;
	name: string;
	description: string;
	language: string | null;
	stars: number;
	forks: number;
	url: string;
}

const GITHUB_GRAPHQL = "https://api.github.com/graphql";
const USER_AGENT = "mk1.io-astro-build";

function getToken(): string | undefined {
	const raw = process.env.GITHUB_TOKEN?.trim();

	return raw && raw.length > 0 ? raw : undefined;
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
	const res = await fetch(url, {
		...init,
		headers: {
			"Accept": "application/vnd.github+json",
			"User-Agent": USER_AGENT,
			...init?.headers,
		},
	});
	if (!res.ok) {
		throw new Error(`HTTP ${res.status} fetching ${url}`);
	}

	return (await res.json()) as T;
}

async function githubGraphql<T>(
	query: string,
	variables: Record<string, unknown>,
	token: string,
): Promise<T> {
	const res = await fetchJson<{ data?: T; errors?: { message: string }[] }>(
		GITHUB_GRAPHQL,
		{
			method: "POST",
			headers: {
				"Authorization": `Bearer ${token}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ query, variables }),
		},
	);
	if (res.errors?.length) {
		throw new Error(
			`GitHub GraphQL: ${res.errors.map((e) => e.message).join("; ")}`,
		);
	}
	if (!res.data) {
		throw new Error("GitHub GraphQL response contained no data");
	}

	return res.data;
}

let cachedContributions: Promise<ContributionDay[]> | undefined;

function buildFallbackContributions(): ContributionDay[] {
	// Deterministic fallback only for offline local dev when GitHub is unreachable.
	const today = new Date();
	today.setUTCHours(0, 0, 0, 0);
	const days: ContributionDay[] = [];
	const total = 52 * 7;
	let seed = 7101;
	function rand() {
		seed = (seed * 1_664_525 + 1_013_904_223) >>> 0;

		return seed / 4_294_967_296;
	}
	for (let i = total - 1; i >= 0; i--) {
		const d = new Date(today.getTime() - i * 86_400_000);
		const iso = d.toISOString().slice(0, 10);
		const v = rand();
		const level = v < 0.5 ? 0 : v < 0.74 ? 1 : v < 0.89 ? 2 : v < 0.96 ? 3 : 4;
		const count = level === 0 ? 0 : Math.round(level * 5 + rand() * 6);
		days.push({ date: iso, count, level });
	}

	return days;
}

export function fetchContributions(): Promise<ContributionDay[]> {
	cachedContributions ??= (async () => {
		try {
			const res = await fetch(
				`https://github.com/users/${SITE.githubUser}/contributions`,
				{ headers: { "User-Agent": USER_AGENT } },
			);
			if (!res.ok) {
				throw new Error(`HTTP ${res.status} fetching contributions`);
			}
			const html = await res.text();
			const counts = new Map(
				[
					...html.matchAll(
						/<tool-tip [^>]*for="([^"]+)"[^>]*>(No|\d+) contributions? on/g,
					),
				].map(([, id, count]) => [id, count === "No" ? 0 : Number(count)]),
			);
			const days = [
				...html.matchAll(
					/<td [^>]*data-date="([\d-]+)" id="([^"]+)" data-level="(\d)"/g,
				),
			].map(([, date, id, level]) => {
				const count = counts.get(id);
				if (count === undefined) {
					throw new Error(`GitHub contributions: no count for ${date}`);
				}

				return { date, count, level: Number(level) };
			});
			if (days.length === 0) {
				throw new Error("GitHub contributions: calendar markup not found");
			}

			return days.sort((a, b) => a.date.localeCompare(b.date));
		} catch (error) {
			if (process.env.CI) {
				throw error;
			}

			return buildFallbackContributions();
		}
	})();

	return cachedContributions;
}

const PINNED_QUERY = `
query ($login: String!) {
  user(login: $login) {
    pinnedItems(first: 6, types: REPOSITORY) {
      nodes {
        ... on Repository {
          name
          owner { login }
          description
          url
          stargazerCount
          forkCount
          primaryLanguage { name }
        }
      }
    }
  }
}
`;

interface RawPinnedRepo {
	name: string;
	owner: { login: string };
	description: string | null;
	url: string;
	stargazerCount: number;
	forkCount: number;
	primaryLanguage: { name: string } | null;
}

let cachedPinned: Promise<PinnedProject[]> | undefined;

export function fetchPinnedProjects(): Promise<PinnedProject[]> {
	cachedPinned ??= (async () => {
		const token = getToken();
		if (!token) {
			return FALLBACK_PINNED;
		}
		try {
			const data = await githubGraphql<{
				user: { pinnedItems: { nodes: (RawPinnedRepo | null)[] } };
			}>(PINNED_QUERY, { login: SITE.githubUser }, token);

			const repos = data.user.pinnedItems.nodes
				.filter((r): r is RawPinnedRepo => r !== null)
				.map((r) => ({
					owner: r.owner.login,
					name: r.name,
					description: r.description ?? "",
					language: r.primaryLanguage?.name ?? null,
					stars: r.stargazerCount,
					forks: r.forkCount,
					url: r.url,
				}));

			return repos.length > 0 ? repos : FALLBACK_PINNED;
		} catch (error) {
			if (process.env.CI) {
				throw error;
			}

			return FALLBACK_PINNED;
		}
	})();

	return cachedPinned;
}
