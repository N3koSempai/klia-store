import type { TFunction } from "i18next";

const KNOWN = [
	"unsupported_file",
	"file_missing",
	"path_unresolved",
	"prefix_missing",
	"invalid_env",
	"download_failed",
	"checksum_mismatch",
	"write_failed",
];

// Los códigos del backend se traducen; lo demás es la salida de Wine, que se
// enseña tal cual para poder buscar el problema.
export const wineError = (t: TFunction, error: unknown): string => {
	const text = String(error);
	return KNOWN.includes(text)
		? t(`wine.error.${text}`)
		: `${t("wine.error.unknown")} ${text}`;
};
