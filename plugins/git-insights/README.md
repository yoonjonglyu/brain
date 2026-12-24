# `@ryuislabs/brain-plugin-git-insights`

Zero-dependency Git history analytics plugin for Brain.

## Tools (`git_insights`)
- `analyzeHotspotsAsync({ repoDir, maxCommits?, limit? })`: Identify churn hotspots and frequently co-changed file pairs.
- `draftReleaseNotesAsync({ repoDir, maxCommits? })`: Group recent commits into `features`, `fixes`, `docs`, and `other`.
