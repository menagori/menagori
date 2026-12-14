# Deploy (GitHub Pages)

menagori is a static site (no backend), published by GitHub Pages at
**https://menagori.github.io/menagori/**.

## How it works

- `.github/workflows/pages.yml` runs on every push to `main` (and by hand: Actions → *Deploy to
  GitHub Pages* → *Run workflow*): `npm ci`, `npm test`, then `npm run build` (typecheck + the
  production build, FoxPack off) with `PAGES_BASE=/menagori/`, and publishes `dist/`.
  A failing test or typecheck stops the deploy; the site keeps the last good version.
- `vite.config.ts` reads `PAGES_BASE` as Vite's `base`; without it (dev, local builds) the base is `/`.
- Repository setting (once): Settings → Pages → Source: **GitHub Actions**.

## Rules for code

- The site is served from a sub-path, so **runtime URLs to files in `public/` must start from
  `import.meta.env.BASE_URL`**, never `/` (see `ui/RecipePicture.tsx`). Paths in `index.html` and
  imported assets are rewritten by Vite and need nothing.
- Check a Pages build locally: `PAGES_BASE=/menagori/ npm run build && npx vite preview --base /menagori/`.
- Browser storage (library, autosave, settings) belongs to the site's origin: projects saved on
  the published site and on `localhost` are separate.
