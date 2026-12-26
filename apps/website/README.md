# Brain Official Product Website (`apps/website`)

Official product landing page, interactive setup configurator, and bilingual (KO/EN) documentation hub for **Brain (`ryuis-brain`)**, built with Vite + React 19 + TypeScript and the newly published **`asharyu-design-react`** + **`asharyu-design-token`** design system.

**Live site:** [https://archive.ryuislabs.com/brain/](https://archive.ryuislabs.com/brain/) (deployed automatically via `.github/workflows/deploy-website.yml`; `vercel.json` is also included for Vercel hosting).
**Design system docs:** [https://docs.ryuislabs.com/](https://docs.ryuislabs.com/)

## Commands

From the repository root:

```sh
pnpm run website:dev      # Start dev server (http://localhost:4173)
pnpm run website:build    # Production build to apps/website/dist
pnpm run website:preview  # Preview production build locally
```

Or directly inside `apps/website`:

```sh
pnpm --filter @ryuis-brain/website typecheck
pnpm --filter @ryuis-brain/website build
```

## Design System

- **Tokens:** `asharyu-design-token/index.css` (Yin-Yang light/dark themes, Wu Xing semantic palette, void spacing rhythm, Nong-dam elevation)
- **Components:** `asharyu-design-react` + `asharyu-design-react/styles.css` (`Button`, `Card`, `Badge`, `Tag`, `Alert`, `Accordion`, `Select`, `Checkbox`, `Switch`, `Divider`, `Typography`, `Navigation`, `NavigationItem`)
- **Theme & Locale:** Persisted in `localStorage` (`brain-site-theme`, `brain-site-locale`) with pre-paint theme hydration.
