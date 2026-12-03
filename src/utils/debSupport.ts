export type SystemFamily = "debian" | "unsupported" | "unknown";

export interface SystemInfo {
	family: SystemFamily;
	name: string | null;
}

// La elección del usuario manda. Sin elección, las funciones .deb están activas
// salvo en sistemas reconocidos como no compatibles; mientras no se conoce el
// sistema quedan apagadas para no lanzar comandos dpkg/apt antes de tiempo.
export const isDebSupportEnabled = (
	preference: boolean | null,
	family: SystemFamily | null,
): boolean => preference ?? (family !== null && family !== "unsupported");
