# Repository Policies

- DSH 默认增量兼容。升级前对照宿主升级指南和插件实际调用的接口。未受影响时保留已支持的版本，遇到字段更名、可选能力等小差异时优先在接口边界做局部适配，并覆盖新旧行为。不要仅因宿主发版或开发依赖升级而提高最低版本。
- 只有核心接口移除、数据语义冲突等重大变更使兼容不可靠，或需要长期维护两套实现时，才将下限提高到满足新要求的最早版本。移除失效分支，在 `handbook.md` 和发布说明中写明原因、受影响版本和升级方式。
- `package.json` 的 `engines.dsh` 与所有 `@deepseek-ai/dsh-*` peer 统一用一个下限。支持该版本全部预发布时写 `>=X.Y.Z-0`，从某个 RC 起才支持时按宿主实际拼写写 `>=X.Y.Z-rc.1`。DSH 按 `includePrerelease: true` 匹配，无需为后续预发布逐条追加 `||`。用 `test/dsh-compat.test.mjs` 检查最低版本、已支持版本、新目标和下限外版本。开发依赖单独锁定同一精确版本，区分声明范围、开发基线和实际验证版本。
- Document user-facing settings and features in `handbook.md`; only edit `README.md` when explicitly requested, and do not modify `intro.md`.
- Display supplementary explanations for settings and options with the shared Tooltip component rather than persistent inline text. Make each explanation accessible by keyboard and assistive technology, and support touch where applicable.
- 准备发版时用 `pnpm release:copy -- --from <上一发布 tag> --to HEAD` 汇总变更并读取 `skills/qqbot-whale-girl/default-persona.json` 的内置 QQ 鲸鱼娘人设，生成 `src/client/core-localization.ts` 的中英 `onboarding.*` 文案，再用 `--check` 校验。
- 准备版本、创建 Git tag 与撰写/发布 GitHub Release 时，遵循 [.agents/skills/dsh-xiaomi-release/SKILL.md](.agents/skills/dsh-xiaomi-release/SKILL.md) 及模板（标题与 tag 一致、包含必选中文章节），并将正文草稿写入 `output/release-<version>.md` 由 `pnpm run lint` 校验。
