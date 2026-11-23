<script setup lang="ts">
import { BLOG_URL, GITHUB_USER } from "../feeds";
import { formatDate } from "../format";
import { useSiteData } from "../site-data";

const { posts, repositories, contributions, profile, friends } =
	await useSiteData();

const elsewhere = [
	{
		label: "GitHub",
		icon: "github-line",
		url: `https://github.com/${GITHUB_USER}`,
	},
	{
		label: "X",
		icon: "twitter-x-line",
		url: "https://x.com/so1v3",
		iconOnly: true,
	},
	{ label: "RSS", icon: "rss-line", url: `${BLOG_URL}/rss.xml` },
	{
		label: "Sponsor",
		icon: "heart-3-line",
		url: `https://github.com/sponsors/${GITHUB_USER}`,
	},
];
</script>

<template>
	<main>
		<div class="home-intro">
			<header class="hero">
				<img
					alt=""
					class="hero-avatar"
					height="72"
					:src="`${profile.avatar}&s=144`"
					width="72"
				/>
				<div class="hero-copy">
					<h1>Ray</h1>
					<p class="hero-bio">
						I maintain open source projects. Studying in Beijing.
					</p>
				</div>
				<ul aria-label="Elsewhere" class="elsewhere">
					<li v-for="link in elsewhere" :key="link.label">
						<a
							:aria-label="link.iconOnly ? link.label : undefined"
							:href="link.url"
							target="_blank"
						>
							<Icon :name="link.icon" />
							<span v-if="!link.iconOnly">{{ link.label }}</span>
						</a>
					</li>
				</ul>
			</header>

			<ContributionCalendar :days="contributions" more-to="/activity" />
		</div>

		<section aria-labelledby="writing" class="block">
			<header class="block-head">
				<h2 id="writing">Writing</h2>
				<a :href="`${BLOG_URL}/posts.html`" target="_blank">
					All posts
					<Icon name="arrow-right-up-line" />
				</a>
			</header>
			<ol class="posts" lang="zh-CN">
				<li v-for="post in posts" :key="post.url">
					<a :href="post.url" target="_blank">
						<span class="post-title">{{ post.title }}</span>
						<span class="meta">
							<span>{{ post.category }}</span>
							<time :datetime="post.date">{{ formatDate(post.date) }}</time>
						</span>
					</a>
				</li>
			</ol>
		</section>

		<section aria-labelledby="projects" class="block">
			<header class="block-head">
				<h2 id="projects">Projects</h2>
				<NuxtLink to="/projects">
					All projects
					<Icon name="arrow-right-line" />
				</NuxtLink>
			</header>
			<ul class="projects">
				<li v-for="project in repositories.pinned" :key="project.url">
					<ProjectCard :project="project" show-owner />
				</li>
			</ul>
		</section>

		<section aria-labelledby="friends" class="block">
			<header class="block-head">
				<h2 id="friends">Friends</h2>
				<NuxtLink to="/friends">
					All {{ friends.length }}
					<Icon name="arrow-right-line" />
				</NuxtLink>
			</header>
			<ul class="friend-chips">
				<li v-for="friend in friends.slice(0, 12)" :key="friend.url">
					<a :href="friend.url" target="_blank">
						<FriendAvatar :friend="friend" :size="22" />
						<span>{{ friend.name }}</span>
					</a>
				</li>
			</ul>
		</section>
	</main>
</template>
