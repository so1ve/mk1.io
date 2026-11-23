<script setup lang="ts">
import type { Project } from "../feeds";
import { formatCompact, formatDate } from "../format";

defineProps<{ projects: Project[] }>();
</script>

<template>
	<ol class="repo-table">
		<li v-for="project in projects" :key="project.url">
			<a class="repo-name" :href="project.url" target="_blank">
				{{ project.name }}
			</a>
			<span class="repo-description">{{ project.description }}</span>
			<span class="repo-language">
				<template v-if="project.language">
					<span
						class="swatch"
						:style="{
							background: project.language.color ?? 'var(--border)',
						}"
					/>
					{{ project.language.name }}
				</template>
			</span>
			<span class="repo-stars">
				<template v-if="project.stars">
					<Icon name="star-line" />
					{{ formatCompact(project.stars) }}
				</template>
			</span>
			<time class="repo-date" :datetime="project.pushedAt">
				{{ formatDate(project.pushedAt) }}
			</time>
		</li>
	</ol>
</template>
