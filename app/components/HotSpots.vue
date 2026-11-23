<script setup lang="ts">
import type { HotSpot } from "../feeds";
import { plural } from "../format";

const props = defineProps<{ spots: HotSpot[] }>();

const mostCommits = Math.max(1, ...props.spots.map((spot) => spot.commits));
const describe = (spot: HotSpot) =>
	[
		plural(spot.commits, "commit"),
		spot.pullRequests > 0 && plural(spot.pullRequests, "PR"),
	]
		.filter(Boolean)
		.join(" · ");
</script>

<template>
	<ol class="spots">
		<li v-for="spot in spots" :key="spot.repo">
			<a class="spot-name" :href="spot.url" target="_blank">
				<span
					class="swatch"
					:style="{ background: spot.language?.color ?? 'var(--border)' }"
				/>
				<span class="owner">{{ spot.repo.split("/")[0] }}/</span>
				<span>{{ spot.repo.split("/")[1] }}</span>
			</a>
			<span
				aria-hidden="true"
				class="spot-share"
				:style="{ '--share': spot.commits / mostCommits }"
			/>
			<span class="spot-count">{{ describe(spot) }}</span>
		</li>
	</ol>
</template>
