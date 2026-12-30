import { baseName } from "../../../../utils/wine";

// "~/.wine" es el entorno por defecto de Wine; los demás se reconocen mejor por
// las apps que tienen dentro.
export const prefixLabel = (path: string, apps: string[]): string => {
	if (path.endsWith("/.wine")) return "~/.wine";
	return apps.length > 0 ? apps.join(", ") : baseName(path);
};
