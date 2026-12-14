// Feature flags, decided when the app is built (Vite env vars). Off unless turned on.
//
// FOXPACK: the FoxPack app (scenes, camera, lighting, video) and everything in menagori that only
// serves it: the "Use in FoxPack" button, Properties → Heights and Point select's Height (lighting
// for FoxPack), and the lesson step about heights. It is not shipped yet.
// Turn it on with VITE_FOXPACK=1 (npm run dev:foxpack / build:foxpack); vite.config.ts then also
// builds FoxPack's pages.

// Written out in full so Vite puts the value in at build time and unused code is dropped from the
// bundle (not only hidden). Only the apps import this file (not core, not the Node tests).
export const FOXPACK: boolean = (import.meta as unknown as { env: Record<string, string | undefined> }).env.VITE_FOXPACK === '1';
