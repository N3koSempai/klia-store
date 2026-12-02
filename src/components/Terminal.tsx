import { Box, Typography } from "@mui/material";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { hues, lines } from "../theme/tokens";

interface TerminalProps {
	output: string[];
	isRunning: boolean;
	/** Cabecera; por defecto, "Instalación de Flatpak". */
	title?: string;
}

export const Terminal = ({ output, isRunning, title }: TerminalProps) => {
	const { t } = useTranslation();
	const terminalRef = useRef<HTMLDivElement>(null);
	const [shouldAutoScroll, setShouldAutoScroll] = useState(true);

	// Detect if user has scrolled manually
	const handleScroll = () => {
		if (terminalRef.current) {
			const { scrollTop, scrollHeight, clientHeight } = terminalRef.current;
			// Check if user is at the bottom (with a small threshold of 10px)
			const isAtBottom = scrollHeight - scrollTop - clientHeight < 10;
			setShouldAutoScroll(isAtBottom);
		}
	};

	// Auto-scroll to bottom when new output arrives, but only if user hasn't scrolled up
	// biome-ignore lint/correctness/useExhaustiveDependencies: terminalRef is a stable ref object
	useEffect(() => {
		if (shouldAutoScroll && terminalRef.current) {
			terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
		}
	}, [output, shouldAutoScroll]);

	return (
		<Box
			sx={{
				position: "relative",
				width: "100%",
				maxWidth: 900,
				margin: "0 auto",
				bgcolor: hues.grayDarker,
				borderRadius: 2,
				overflow: "hidden",
				border: `1px solid ${lines.default}`,
			}}
		>
			{/* Header de la terminal */}
			<Box
				sx={{
					bgcolor: hues.grayDark,
					px: 2,
					py: 1,
					display: "flex",
					alignItems: "center",
					gap: 1,
				}}
			>
				<Box
					sx={{
						width: 12,
						height: 12,
						borderRadius: "50%",
						bgcolor: hues.macRed,
					}}
				/>
				<Box
					sx={{
						width: 12,
						height: 12,
						borderRadius: "50%",
						bgcolor: hues.macYellow,
					}}
				/>
				<Box
					sx={{
						width: 12,
						height: 12,
						borderRadius: "50%",
						bgcolor: hues.green,
					}}
				/>
				<Typography
					variant="caption"
					sx={{ ml: 2, color: "rgba(255, 255, 255, 0.6)" }}
				>
					{title ?? t("terminal.flatpakInstallation")}
				</Typography>
			</Box>

			{/* Región aria-live oculta — solo anuncia la última línea nueva */}
			<Box
				aria-live="polite"
				aria-atomic="true"
				sx={{
					position: "absolute",
					width: "1px",
					height: "1px",
					overflow: "hidden",
					clip: "rect(0,0,0,0)",
					whiteSpace: "nowrap",
					pointerEvents: "none",
				}}
			>
				{output[output.length - 1]?.replace(/^\r/, "") ?? ""}
			</Box>

			{/* Contenido de la terminal */}
			<Box
				ref={terminalRef}
				onScroll={handleScroll}
				role="log"
				aria-label={title ?? t("terminal.flatpakInstallation")}
				aria-relevant="additions"
				sx={{
					p: 2,
					height: 500,
					overflowY: "auto",
					fontFamily: "'Fira Code', 'Courier New', monospace",
					fontSize: "0.9rem",
					color: hues.grayLight,
					whiteSpace: "pre-wrap",
					wordBreak: "break-word",
					"&::-webkit-scrollbar": {
						width: "8px",
					},
					"&::-webkit-scrollbar-track": {
						bgcolor: "transparent",
					},
					"&::-webkit-scrollbar-thumb": {
						bgcolor: lines.strong,
						borderRadius: "4px",
						"&:hover": {
							bgcolor: lines.strong,
						},
					},
				}}
			>
				{output.length === 0 && !isRunning && (
					<Typography sx={{ color: "rgba(255, 255, 255, 0.5)" }}>
						{t("terminal.waitingForInstallation")}
					</Typography>
				)}
				{output.map((line, index) => {
					// If the line starts with \r, it's meant to overwrite the previous line in a real terminal.
					// In our web terminal, we just show it, but the parent component (AppDetails)
					// should ideally handle the overwriting logic.
					// For now, we just ensure it's rendered cleanly.
					return (
						// biome-ignore lint/suspicious/noArrayIndexKey: Terminal output is append-only, index is safe here
						<Box key={index} sx={{ mb: 0.5 }}>
							{line.replace(/^\r/, "")}
						</Box>
					);
				})}
				{isRunning && (
					<Box
						component="span"
						sx={{
							display: "inline-block",
							width: 8,
							height: 16,
							bgcolor: hues.grayLight,
							animation: "blink 1s step-end infinite",
							ml: 0.5,
							"@keyframes blink": {
								"0%, 100%": { opacity: 1 },
								"50%": { opacity: 0 },
							},
						}}
					/>
				)}
			</Box>
		</Box>
	);
};
