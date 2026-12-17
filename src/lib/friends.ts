import { parse as parseYaml } from "yaml";

import friendsRaw from "../data/friends.yaml?raw";
import { formatHost } from "./format";

export interface Friend {
	name: string;
	url: string;
	host: string;
	avatar: string | null;
	description: string | null;
}

interface RawFriend {
	name: string;
	url: string;
	avatar?: string;
	description?: string;
}

let cached: Friend[] | undefined;

export function getFriends(): Friend[] {
	if (cached) {
		return cached;
	}
	const parsed = (parseYaml(friendsRaw) as RawFriend[]) ?? [];
	cached = parsed.map((item) => ({
		name: item.name,
		url: item.url,
		host: formatHost(item.url),
		avatar: item.avatar ?? null,
		description: item.description ?? null,
	}));

	return cached;
}
