# Repository Policies

- Adapt directly to new DSH host baselines without legacy compatibility fallbacks.
- Document user-facing settings and features in `handbook.md`; only edit `README.md` when explicitly requested, and do not modify `intro.md`.
- Display supplementary explanations for settings and options with the shared Tooltip component rather than persistent inline text. Make each explanation accessible by keyboard and assistive technology, and support touch where applicable.
- 准备发版时用 `pnpm release:copy -- --from <上一发布 tag> --to HEAD` 汇总变更并读取 `skills/qqbot-whale-girl/default-persona.json` 的内置 QQ 鲸鱼娘人设，生成 `src/client/core-localization.ts` 的中英 `onboarding.*` 文案，再用 `--check` 校验。
- 准备版本、创建 Git tag 与撰写/发布 GitHub Release 时，遵循 [.agents/skills/dsh-xiaomi-release/SKILL.md](.agents/skills/dsh-xiaomi-release/SKILL.md) 及模板（标题与 tag 一致、包含必选中文章节），并将正文草稿写入 `output/release-<version>.md` 由 `pnpm run lint` 校验。
