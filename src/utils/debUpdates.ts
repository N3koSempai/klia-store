// Lógica pura de las actualizaciones .deb y de la selección de "Actualizar todo".

export type DebUpdateState =
	| "update"
	| "current"
	| "no_source"
	| "held"
	| "deferred";

export interface DebUpdateStatus {
	package: string;
	installed_version: string;
	candidate_version: string;
	state: DebUpdateState;
	origin: string | null;
}

export interface DebUpdatesReport {
	packages: DebUpdateStatus[];
	lists_updated_at: number | null;
}

export interface DebTarget {
	package: string;
	version: string;
}

export interface DebPlanChange {
	package: string;
	from: string | null;
	to: string;
}

export type DebBlockCode =
	| "held"
	| "removals"
	| "downgrade"
	| "unauthenticated"
	| "apt_error"
	| "stale";

export interface DebUpdatePlan {
	changes: DebPlanChange[];
	blocked: { code: DebBlockCode; detail: string } | null;
}

export const toDebTarget = (status: DebUpdateStatus): DebTarget => ({
	package: status.package,
	version: status.candidate_version,
});

/** Cambios del plan que el usuario no pidió: dependencias que se arrastran. */
export const planDependencies = (
	changes: DebPlanChange[],
	targets: DebTarget[],
): DebPlanChange[] => {
	const requested = new Set(targets.map((t) => t.package));
	return changes.filter((c) => !requested.has(c.package.split(":")[0]));
};

/** Identifica una selección, para no confirmar con el plan de otra anterior. */
export const targetsKey = (targets: DebTarget[]): string =>
	targets
		.map((t) => `${t.package}=${t.version}`)
		.sort()
		.join(" ");

export type GroupState = "all" | "some" | "none";

export const groupState = (
	ids: string[],
	selected: ReadonlySet<string>,
): GroupState => {
	const count = ids.filter((id) => selected.has(id)).length;
	if (count === 0) return "none";
	return count === ids.length ? "all" : "some";
};

export const toggleId = (
	selected: ReadonlySet<string>,
	id: string,
): Set<string> => {
	const next = new Set(selected);
	if (!next.delete(id)) next.add(id);
	return next;
};

/** Casilla de grupo: completo → nada; vacío o parcial → todo. */
export const toggleGroup = (
	selected: ReadonlySet<string>,
	ids: string[],
): Set<string> => {
	const next = new Set(selected);
	const clear = groupState(ids, selected) === "all";
	for (const id of ids) {
		if (clear) next.delete(id);
		else next.add(id);
	}
	return next;
};

/**
 * Refs de runtimes y extensiones con actualización pendiente. Nunca incluye una
 * app del usuario: las excluidas no pueden colarse en la fase de sistema.
 */
export const selectSystemRefs = (
	updates: Array<{ appId: string; branch: string }>,
	userAppIds: ReadonlySet<string>,
): string[] => [
	...new Set(
		updates
			.filter((u) => !userAppIds.has(u.appId))
			.map((u) => (u.branch ? `${u.appId}//${u.branch}` : u.appId)),
	),
];

/** "https://dl.google.com/linux/deb stable/main" → "dl.google.com". */
export const originHost = (origin: string): string => {
	const [location] = origin.split(" ");
	return location.replace(/^[a-z+]+:\/*/i, "").split("/")[0] || location;
};
