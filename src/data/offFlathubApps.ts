import cetroLogo from "../assets/internalPromo/cetro_logo.svg";
import kliaIpcamLogo from "../assets/internalPromo/klia_ipcam_logo.png";
import kliaKompressLogo from "../assets/internalPromo/klia_kompress_logo.png";
import kliaScalerPlayerLogo from "../assets/internalPromo/klia_scaler_player_logo.png";
import kliaTranscribeLogo from "../assets/internalPromo/klia_transcribe_logo.webp";
import type { CategoryApp } from "../types";

const GITHUB_RAW =
	"https://raw.githubusercontent.com/N3koSempai/klia-kompress/main";
const TRANSCRIBE_GITHUB_RAW =
	"https://raw.githubusercontent.com/N3koSempai/klia_transcription/main";
// Este repo usa `master` como rama por defecto.
const SCALER_GITHUB_RAW =
	"https://raw.githubusercontent.com/N3koSempai/klia-scaler-player/master";
const IPCAM_GITHUB_RAW =
	"https://raw.githubusercontent.com/N3koSempai/ipcam/main";

const CETRO_GITHUB_RAW =
	"https://raw.githubusercontent.com/N3koSempai/Cetro/main";

export const OFF_FLATHUB_APPS: Record<string, CategoryApp> = {
	"io.github.N3kosempai.klia-kompress": {
		app_id: "io.github.N3kosempai.klia-kompress",
		name: "Klia Kompress",
		summary:
			"Desktop image compression and conversion tool built for privacy, speed, and quality.",
		description:
			"Klia Kompress is a desktop image compression and conversion tool built for privacy, speed, and quality. Everything runs locally on your machine — no uploads, no cloud, no servers.",
		id: "io.github.N3kosempai.klia-kompress",
		type: "desktop-application",
		translations: {},
		project_license: "LicenseRef-proprietary",
		is_free_license: false,
		icon: kliaKompressLogo,
		main_categories: "Utility",
		sub_categories: [],
		developer_name: "N3koSempai",
		verification_verified: true,
		verification_method: "none",
		verification_login_name: "N3koSempai",
		verification_login_provider: "github",
		verification_login_is_organization: null,
		verification_website: null,
		verification_timestamp: null,
		runtime: "org.gnome.Platform/x86_64/47",
		updated_at: 1748736000,
		arches: ["x86_64"],
		added_at: 1748736000,
		trending: 0,
		installs_last_month: 0,
		isMobileFriendly: false,
		keywords: ["compression", "archive", "zip", "tar"],
		screenshots: [
			{
				sizes: [
					{
						width: "1920",
						height: "1080",
						scale: "1",
						src: `${GITHUB_RAW}/screenshots/kompressHome.png`,
					},
				],
			},
			{
				sizes: [
					{
						width: "1920",
						height: "1080",
						scale: "1",
						src: `${GITHUB_RAW}/screenshots/kompressSave.png`,
					},
				],
			},
			{
				sizes: [
					{
						width: "1920",
						height: "1080",
						scale: "1",
						src: `${GITHUB_RAW}/screenshots/kompress_start.png`,
					},
				],
			},
		],
		urls: {
			homepage: "https://github.com/N3koSempai/klia-kompress",
			vcs_browser: "https://github.com/N3koSempai/klia-kompress",
		},
	},
	"io.github.N3kosempai.klia-transcribe": {
		app_id: "io.github.N3kosempai.klia-transcribe",
		name: "Klia Transcription",
		summary: "Local call transcription with diarization and AI summarization",
		description:
			"klia records your system's output audio during your calls (Google Meet and similar) and produces a speaker-separated transcription — entirely on your machine. No browser extension required and no audio is sent to any cloud service. Recordings are stored encrypted on your disk.\n\nIncludes automatic summaries, task and decision extraction, transcript translation, and Q&A about the call, reusing hetairos-ai's language model when installed.",
		id: "io.github.N3kosempai.klia-transcribe",
		type: "desktop-application",
		translations: {},
		project_license: "LicenseRef-proprietary",
		is_free_license: false,
		icon: kliaTranscribeLogo,
		main_categories: "AudioVideo",
		sub_categories: [],
		developer_name: "N3koSempai",
		verification_verified: true,
		verification_method: "none",
		verification_login_name: "N3koSempai",
		verification_login_provider: "github",
		verification_login_is_organization: null,
		verification_website: null,
		verification_timestamp: null,
		runtime: "org.gnome.Platform/x86_64/49",
		updated_at: 1790447449,
		arches: ["x86_64"],
		added_at: 1790447449,
		trending: 0,
		installs_last_month: 0,
		isMobileFriendly: false,
		keywords: [
			"transcription",
			"transcripción",
			"llamadas",
			"calls",
			"meet",
			"diarization",
			"diarización",
			"subtitles",
		],
		screenshots: [
			{
				sizes: [
					{
						width: "1815",
						height: "1144",
						scale: "1",
						src: `${TRANSCRIBE_GITHUB_RAW}/screenshots/transcription_home.png`,
					},
				],
			},
			{
				sizes: [
					{
						width: "1815",
						height: "1144",
						scale: "1",
						src: `${TRANSCRIBE_GITHUB_RAW}/screenshots/transcription_resume.png`,
					},
				],
			},
			{
				sizes: [
					{
						width: "1815",
						height: "1144",
						scale: "1",
						src: `${TRANSCRIBE_GITHUB_RAW}/screenshots/transcription_ask.png`,
					},
				],
			},
			{
				sizes: [
					{
						width: "1769",
						height: "1098",
						scale: "1",
						src: `${TRANSCRIBE_GITHUB_RAW}/screenshots/transcription_benefic.png`,
					},
				],
			},
		],
		urls: {
			homepage: "https://kliahub.xyz",
			vcs_browser: "https://github.com/N3koSempai/klia_transcription",
		},
	},
	"io.github.N3kosempai.klia-scaler-player": {
		app_id: "io.github.N3kosempai.klia-scaler-player",
		name: "Klia Scaler Player",
		summary: "Video player with real-time AI upscaling",
		description:
			"Klia Scaler Player is a video player built on mpv and libplacebo that upscales video in real time on your GPU. Choose FSR, ArtCNN or Anime4K profiles from the player and watch lower-resolution video sharper on a larger screen. SDR and HDR video are supported.",
		id: "io.github.N3kosempai.klia-scaler-player",
		type: "desktop-application",
		translations: {},
		project_license: "LicenseRef-proprietary",
		is_free_license: false,
		icon: kliaScalerPlayerLogo,
		main_categories: "AudioVideo",
		sub_categories: [],
		developer_name: "N3koSempai",
		verification_verified: true,
		verification_method: "none",
		verification_login_name: "N3koSempai",
		verification_login_provider: "github",
		verification_login_is_organization: null,
		verification_website: null,
		verification_timestamp: null,
		runtime: "org.gnome.Platform/x86_64/49",
		updated_at: 1792972800,
		arches: ["x86_64"],
		added_at: 1792972800,
		trending: 0,
		installs_last_month: 0,
		isMobileFriendly: false,
		keywords: ["video", "player", "upscaling", "mpv", "fsr", "anime4k", "hdr"],
		screenshots: [
			{
				sizes: [
					{
						width: "1024",
						height: "640",
						scale: "1",
						src: `${SCALER_GITHUB_RAW}/screenshots/klia_scaler_player_1.webp`,
					},
				],
			},
			{
				sizes: [
					{
						width: "1024",
						height: "640",
						scale: "1",
						src: `${SCALER_GITHUB_RAW}/screenshots/klia_scaler_player_2.webp`,
					},
				],
			},
		],
		urls: {
			homepage: "https://github.com/N3koSempai/klia-scaler-player",
			vcs_browser: "https://github.com/N3koSempai/klia-scaler-player",
		},
	},
	"io.github.N3kosempai.klia-ipcam": {
		app_id: "io.github.N3kosempai.klia-ipcam",
		name: "Klia IPCam",
		summary: "All your IP cameras on a single screen",
		description:
			"Klia IPCam shows all your ONVIF and RTSP cameras together in one grid, with smooth GPU-accelerated video. It finds the cameras on your network, lets you expand any of them to full quality and control PTZ cameras. Your cameras and passwords stay on your computer: no accounts, no telemetry, no cloud.",
		id: "io.github.N3kosempai.klia-ipcam",
		type: "desktop-application",
		translations: {},
		project_license: "LicenseRef-proprietary",
		is_free_license: false,
		icon: kliaIpcamLogo,
		main_categories: "AudioVideo",
		sub_categories: [],
		developer_name: "N3koSempai",
		verification_verified: true,
		verification_method: "none",
		verification_login_name: "N3koSempai",
		verification_login_provider: "github",
		verification_login_is_organization: null,
		verification_website: null,
		verification_timestamp: null,
		runtime: "org.freedesktop.Platform/x86_64/25.08",
		updated_at: 1794182400,
		arches: ["x86_64"],
		added_at: 1794182400,
		trending: 0,
		installs_last_month: 0,
		isMobileFriendly: false,
		keywords: [
			"camera",
			"ipcam",
			"onvif",
			"rtsp",
			"ptz",
			"surveillance",
			"cctv",
		],
		screenshots: [
			{
				sizes: [
					{
						width: "1280",
						height: "596",
						scale: "1",
						src: `${IPCAM_GITHUB_RAW}/screenshots/grid.png`,
					},
				],
			},
			{
				sizes: [
					{
						width: "1280",
						height: "720",
						scale: "1",
						src: `${IPCAM_GITHUB_RAW}/screenshots/wizard.png`,
					},
				],
			},
		],
		urls: {
			homepage: "https://github.com/N3koSempai/ipcam",
			vcs_browser: "https://github.com/N3koSempai/ipcam",
		},
	},
	"io.github.N3koSempai.Cetro": {
		app_id: "io.github.N3koSempai.Cetro",
		name: "Cetro Browser",
		summary:
			"A lightweight web browser with search powered by your own local AI",
		description:
			"Cetro is a lightweight web browser built on WebKitGTK. A new tab has two inputs: ask the AI, or search and open addresses as usual. Answers are generated on your own machine by Hetairos AI and cite their sources; without it, Cetro is a regular browser. It includes downloads with pause and resume, history, bookmarks, saved logins and a text-only reader mode. There is no ad blocking yet, and the interface is in Spanish.",
		id: "io.github.N3koSempai.Cetro",
		type: "desktop-application",
		translations: {},
		project_license: "LicenseRef-proprietary",
		is_free_license: false,
		icon: cetroLogo,
		main_categories: "Network",
		sub_categories: [],
		developer_name: "N3koSempai",
		verification_verified: true,
		verification_method: "none",
		verification_login_name: "N3koSempai",
		verification_login_provider: "github",
		verification_login_is_organization: null,
		verification_website: null,
		verification_timestamp: null,
		runtime: "org.gnome.Platform/x86_64/51",
		updated_at: 1796428800,
		arches: ["x86_64", "aarch64"],
		added_at: 1796428800,
		trending: 0,
		installs_last_month: 0,
		isMobileFriendly: false,
		keywords: ["browser", "navegador", "web", "ai", "search", "privacy"],
		screenshots: [
			{
				sizes: [
					{
						width: "1200",
						height: "800",
						scale: "1",
						src: `${CETRO_GITHUB_RAW}/screenshots/home.png`,
					},
				],
			},
			{
				sizes: [
					{
						width: "1200",
						height: "800",
						scale: "1",
						src: `${CETRO_GITHUB_RAW}/screenshots/question.png`,
					},
				],
			},
		],
		urls: {
			homepage: "https://github.com/N3koSempai/Cetro",
			vcs_browser: "https://github.com/N3koSempai/Cetro",
		},
	},
};
