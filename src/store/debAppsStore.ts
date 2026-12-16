import { create } from "zustand";
import type { DebUpdatesReport } from "../utils/debUpdates";
import type { InstalledAppInfo } from "./installedAppsStore";

// Resultado de comprobar una lista concreta de apps: se guarda la lista (por
// referencia) para saber si el chequeo sigue vigente.
export interface DebCheckResult {
	apps: InstalledAppInfo[];
	report: DebUpdatesReport | null;
}

// Estado de las apps .deb a nivel de sesión. Vive fuera de la página "Mis apps"
// para que sobreviva a la navegación: al volver no se repite la comprobación y
// el contador de Home puede sumar las actualizaciones .deb ya detectadas.
interface DebAppsStore {
	debApps: InstalledAppInfo[] | null;
	isLoadingDebs: boolean;
	checkResult: DebCheckResult | null;
	setDebApps: (
		apps:
			| InstalledAppInfo[]
			| null
			| ((prev: InstalledAppInfo[] | null) => InstalledAppInfo[] | null),
	) => void;
	setIsLoadingDebs: (value: boolean) => void;
	setCheckResult: (result: DebCheckResult | null) => void;
}

export const useDebAppsStore = create<DebAppsStore>((set) => ({
	debApps: null,
	isLoadingDebs: false,
	checkResult: null,
	setDebApps: (apps) =>
		set((state) => ({
			debApps: typeof apps === "function" ? apps(state.debApps) : apps,
		})),
	setIsLoadingDebs: (value) => set({ isLoadingDebs: value }),
	setCheckResult: (result) => set({ checkResult: result }),
}));
