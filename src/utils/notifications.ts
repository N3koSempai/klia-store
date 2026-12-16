// Lógica pura de las notificaciones (sin React ni base de datos).

export interface PopupCandidate {
	id: string;
	popup?: boolean;
}

// La primera notificación marcada para mostrarse sola que el usuario aún no ha
// visto. Solo sale una cada vez: las siguientes aparecen en el arranque
// siguiente, para no apilar ventanas.
export const nextPopup = <T extends PopupCandidate>(
	notifications: T[],
	isViewed: (id: string) => boolean,
): T | null => notifications.find((n) => n.popup && !isViewed(n.id)) ?? null;
