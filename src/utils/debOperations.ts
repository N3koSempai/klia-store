import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { DebPlanChange, DebTarget } from "./debUpdates";

export interface DebOperationResult {
	exitCode: number;
	/** Rechazo del backend antes de ejecutar nada (`plan_changed`, etc.). */
	error?: string;
}

// El comando devuelve el código de salida; la salida llega por un evento propio
// para no mezclarse con las operaciones de Flatpak.
const runDebCommand = async (
	command: "apply_deb_updates" | "refresh_deb_sources",
	args: Record<string, unknown>,
	onOutput: (line: string) => void,
): Promise<DebOperationResult> => {
	const unlisten = await listen<string>("deb-update-output", (event) =>
		onOutput(event.payload),
	);
	try {
		return { exitCode: await invoke<number>(command, args) };
	} catch (error) {
		return { exitCode: -1, error: String(error) };
	} finally {
		unlisten();
	}
};

export const applyDebUpdates = (
	targets: DebTarget[],
	reviewed: DebPlanChange[],
	onOutput: (line: string) => void,
) => runDebCommand("apply_deb_updates", { targets, reviewed }, onOutput);

export const refreshDebSources = (onOutput: (line: string) => void) =>
	runDebCommand("refresh_deb_sources", {}, onOutput);

/** Clave i18n que explica por qué falló una operación apt. */
export const debFailureKey = ({ exitCode, error }: DebOperationResult) => {
	if (error === "plan_changed" || error === "plan_blocked") {
		return "debUpdates.errorPlanChanged";
	}
	if (error === "apt_busy") return "debUpdates.errorBusy";
	// Códigos de pkexec: 126 diálogo descartado, 127 sin autorización o agente.
	if (!error && (exitCode === 126 || exitCode === 127)) {
		return "debUpdates.errorAuth";
	}
	return "debUpdates.errorGeneric";
};
