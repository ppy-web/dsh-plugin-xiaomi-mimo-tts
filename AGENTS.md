# Repository Policies

- Adapt directly to new DSH host baselines without legacy compatibility fallbacks.
- Document user-facing settings and features in `handbook.md`; only edit `README.md` when explicitly requested, and do not modify `intro.md`.
- Display supplementary explanations for settings and options with the shared Tooltip component rather than persistent inline text. Make each explanation accessible by keyboard and assistive technology, and support touch where applicable.
- 准备发版时用 `pnpm release:copy -- --from <上一发布 tag> --to HEAD` 汇总变更并读取 `skills/qqbot-whale-girl/default-persona.json` 的内置 QQ 鲸鱼娘人设，生成 `src/client/core-localization.ts` 的中英 `onboarding.*` 文案，再用 `--check` 校验。
