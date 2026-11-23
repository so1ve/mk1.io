<script setup lang="ts">
import type { Project } from "../feeds";
import { GITHUB_USER } from "../feeds";
import { useSiteData } from "../site-data";

const { repositories, hotSpots, builtAt } = await useSiteData();

const DAY = 24 * 60 * 60 * 1000;
const MIN_FEATURED_SCORE = 4.2;
const now = Date.parse(builtAt);
const recentWork = new Map(
	hotSpots.map((spot) => [spot.url, spot.commits + spot.pullRequests * 5]),
);

// Rank active repositories by combining popularity (log-scaled stars and
// forks), recency decay (~1-year half-life), and recent commit/PR activity so
// active work surfaces above stale repos without burying popular libraries.
function repoScore(project: Project) {
	const ageDays = Math.max(0, (now - Date.parse(project.pushedAt)) / DAY);
	const recency = 0.5 ** (ageDays / 365);
	const impact = Math.log2(1 + project.stars + project.forks * 0.5);
	const activity = Math.min(
		1.5,
		Math.log2(1 + (recentWork.get(project.url) ?? 0)) * 0.2,
	);
	const described = project.description ? 0.8 : 0;

	return (
		impact * (0.35 + 0.65 * recency) + recency * 1.2 + activity + described
	);
}

const pinnedUrls = new Set(repositories.pinned.map((project) => project.url));
const scored = repositories.owned
	.filter((project) => !project.archived && !pinnedUrls.has(project.url))
	.map((project) => ({ project, score: repoScore(project) }))
	.toSorted(
		(a, b) =>
			b.score - a.score || b.project.pushedAt.localeCompare(a.project.pushedAt),
	);

const featured = scored
	.filter((entry) => entry.score >= MIN_FEATURED_SCORE)
	.map((entry) => entry.project);
const more = scored
	.filter((entry) => entry.score < MIN_FEATURED_SCORE)
	.map((entry) => entry.project);
// GitHub counts a contribution even for a single commit; keep the list to
// projects with some following.
const contributed = repositories.contributed.filter(
	(project: Project) => !project.archived && project.stars >= 50,
);
const githubUrl = `https://github.com/${GITHUB_USER}`;

useHead({ title: "Projects" });
</script>

<template>
	<main>
		<header class="page-head">
			<h1>Projects</h1>
			<p class="lede">
				Public
				<a :href="githubUrl" target="_blank">GitHub</a>
				repositories.
			</p>
		</header>

		<section aria-labelledby="pinned" class="block">
			<header class="block-head"><h2 id="pinned">Pinned</h2></header>
			<ul class="projects">
				<li v-for="project in repositories.pinned" :key="project.url">
					<ProjectCard :project="project" show-owner />
				</li>
			</ul>
		</section>

		<section aria-labelledby="mine" class="block">
			<header class="block-head">
				<h2 id="mine">My repositories</h2>
				<span class="block-note">{{ scored.length }}</span>
			</header>
			<RepoTable :projects="featured" />
			<details v-if="more.length > 0" class="repo-more">
				<summary>{{ more.length }} more repositories</summary>
				<RepoTable :projects="more" />
			</details>
		</section>

		<section
			v-if="contributed.length > 0"
			aria-labelledby="contributed"
			class="block"
		>
			<header class="block-head">
				<h2 id="contributed">Contributed to</h2>
				<span class="block-note">Recent commits or pull requests</span>
			</header>
			<ul class="projects">
				<li v-for="project in contributed" :key="project.url">
					<ProjectCard :project="project" show-owner />
				</li>
			</ul>
		</section>
	</main>
</template>
