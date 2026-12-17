import { createHash } from "node:crypto";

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

export interface StaticComment {
	id: string;
	url: string;
	author: string;
	authorUrl: string | null;
	avatar: string | null;
	html: string;
	createdAt: string;
	edited: boolean;
	replies: StaticComment[];
}

export interface StaticDiscussion {
	count: number;
	comments: StaticComment[];
}

export interface StaticCommentResult {
	available: boolean;
	discussion?: StaticDiscussion;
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

const DISCUSSIONS_QUERY = `
query($owner: String!, $name: String!, $categoryId: ID!, $after: String) {
  repository(owner: $owner, name: $name) {
    discussions(first: 100, after: $after, categoryId: $categoryId) {
      pageInfo { hasNextPage endCursor }
      nodes { number title body }
    }
  }
}
`;

const COMMENT_FIELDS = `
  id
  url
  bodyHTML
  createdAt
  lastEditedAt
  isMinimized
  author { login avatarUrl url }
`;

const COMMENTS_QUERY = `
query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    discussion(number: $number) {
      comments(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          ${COMMENT_FIELDS}
          replies(first: 100) {
            pageInfo { hasNextPage endCursor }
            nodes { ${COMMENT_FIELDS} }
          }
        }
      }
    }
  }
}
`;

const REPLIES_QUERY = `
query($id: ID!, $after: String) {
  node(id: $id) {
    ... on DiscussionComment {
      replies(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { ${COMMENT_FIELDS} }
      }
    }
  }
}
`;

interface PageInfo {
	hasNextPage: boolean;
	endCursor: string | null;
}

interface ApiAuthor {
	login: string;
	avatarUrl: string;
	url: string;
}

interface ApiComment {
	id: string;
	url: string;
	bodyHTML: string;
	createdAt: string;
	lastEditedAt: string | null;
	isMinimized: boolean;
	author: ApiAuthor | null;
	replies?: { nodes: (ApiComment | null)[]; pageInfo: PageInfo };
}

const mapComment = (
	raw: ApiComment,
	replies: StaticComment[],
): StaticComment => ({
	id: raw.id,
	url: raw.url,
	author: raw.author?.login ?? "ghost",
	authorUrl: raw.author?.url ?? null,
	avatar: raw.author?.avatarUrl ?? null,
	html: raw.bodyHTML,
	createdAt: raw.createdAt,
	edited: raw.lastEditedAt !== null,
	replies,
});

interface DiscussionIndex {
	available: boolean;
	nodes: { number: number; title: string; body: string }[];
}

let cachedDiscussionIndex: Promise<DiscussionIndex> | undefined;
const cachedThreads = new Map<number, Promise<StaticDiscussion>>();

function fetchDiscussionIndex(): Promise<DiscussionIndex> {
	cachedDiscussionIndex ??= (async () => {
		const token = getToken();
		if (!token) {
			return { available: false, nodes: [] };
		}

		const [owner, name] = SITE.giscus.repo.split("/");
		if (!owner || !name) {
			return { available: false, nodes: [] };
		}

		try {
			const nodes: { number: number; title: string; body: string }[] = [];
			let after: string | null = null;

			interface DiscussionsPageResponse {
				repository: {
					discussions: {
						pageInfo: PageInfo;
						nodes: ({ number: number; title: string; body: string } | null)[];
					};
				} | null;
			}

			for (;;) {
				const data: DiscussionsPageResponse =
					await githubGraphql<DiscussionsPageResponse>(
						DISCUSSIONS_QUERY,
						{
							owner,
							name,
							categoryId: SITE.giscus.categoryId,
							after,
						},
						token,
					);
				const page = data.repository?.discussions;
				if (!page) {
					break;
				}
				for (const node of page.nodes) {
					if (node) {
						nodes.push(node);
					}
				}
				if (!page.pageInfo.hasNextPage) {
					break;
				}
				after = page.pageInfo.endCursor;
			}

			return { available: true, nodes };
		} catch (error) {
			if (process.env.CI) {
				throw error;
			}

			return { available: false, nodes: [] };
		}
	})();

	return cachedDiscussionIndex;
}

/**
 * Fetches static GitHub Discussions comments at build time for a single page term,
 * matching Giscus specific-term SHA-1 hashes (or exact discussion title).
 */
export async function fetchStaticComment(
	term: string,
): Promise<StaticCommentResult> {
	const index = await fetchDiscussionIndex();
	if (!index.available) {
		return { available: false };
	}

	const hash = createHash("sha1").update(term).digest("hex");
	const match = index.nodes.find(
		(node) => node.body.includes(hash) || node.title === term,
	);
	if (!match) {
		return { available: true };
	}

	const token = getToken();
	const [owner, name] = SITE.giscus.repo.split("/");
	if (!token || !owner || !name) {
		return { available: false };
	}

	let threadPromise = cachedThreads.get(match.number);
	if (!threadPromise) {
		threadPromise = fetchDiscussionComments(owner, name, match.number, token);
		cachedThreads.set(match.number, threadPromise);
	}

	try {
		return { available: true, discussion: await threadPromise };
	} catch (error) {
		if (process.env.CI) {
			throw error;
		}

		return { available: false };
	}
}

async function fetchDiscussionComments(
	owner: string,
	name: string,
	number: number,
	token: string,
): Promise<StaticDiscussion> {
	const comments: StaticComment[] = [];
	let after: string | null = null;

	interface CommentsPageResponse {
		repository: {
			discussion: {
				comments: {
					pageInfo: PageInfo;
					nodes: (ApiComment | null)[];
				};
			} | null;
		} | null;
	}

	for (;;) {
		const data: CommentsPageResponse =
			await githubGraphql<CommentsPageResponse>(
				COMMENTS_QUERY,
				{ owner, name, number, after },
				token,
			);
		const page = data.repository?.discussion?.comments;
		if (!page) {
			break;
		}
		for (const raw of page.nodes) {
			if (!raw || raw.isMinimized) {
				continue;
			}
			const replyNodes: (ApiComment | null)[] = [...(raw.replies?.nodes ?? [])];
			let replyCursor = raw.replies?.pageInfo.hasNextPage
				? raw.replies.pageInfo.endCursor
				: null;
			while (replyCursor) {
				const more = await githubGraphql<{
					node: {
						replies: { pageInfo: PageInfo; nodes: (ApiComment | null)[] };
					} | null;
				}>(REPLIES_QUERY, { id: raw.id, after: replyCursor }, token);
				const rpage = more.node?.replies;
				if (!rpage) {
					break;
				}
				replyNodes.push(...rpage.nodes);
				replyCursor = rpage.pageInfo.hasNextPage
					? rpage.pageInfo.endCursor
					: null;
			}
			const replies = replyNodes
				.filter((r): r is ApiComment => r !== null && !r.isMinimized)
				.map((r) => mapComment(r, []));
			comments.push(mapComment(raw, replies));
		}
		if (!page.pageInfo.hasNextPage) {
			break;
		}
		after = page.pageInfo.endCursor;
	}

	const count = comments.reduce((acc, c) => acc + 1 + c.replies.length, 0);

	return { count, comments };
}
