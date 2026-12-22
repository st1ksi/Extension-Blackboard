# Changelog

This file records development history, not a claim that every version was published
as a GitHub Release. Entries summarize previous notes. Dates are omitted where no
release date was established. Current behavior is described in [README.md](README.md).

## 1.20.1

- Start new installations with simulation and automatic scene backgrounds off.
  Enable either feature through global defaults or this chat's settings. Keep
  saved preferences for existing installations and chats.
- Skip automatic world-state writes in chats with simulation disabled. Opening
  a chat no longer creates a snapshot or schedules a Blackboard save.
- Add a Control Panel and Inspector screenshot and shorten the README.

## 1.20.0 — 2026-11-16 — Separate simulation connection

- Release the approved 1.19.2 build: use a saved Chat Completion profile for
  world preparation and checks while the main connection writes the narration.
- Include profile-scoped API-key entry in the Control Panel, frozen connection
  recovery and safe connection/model details in private reports. Current connection
  remains the default; Global / This chat and optional reviews are supported.
- Include the bounded reasoning-history processing fix from 1.19.1.
- Validated with 608 automated tests and browser checks against original ST 1.19.0
  resources using simulated providers. No behavior changes during release promotion.

## 1.19.2 — 2026-11-12 — Separate simulation connection

- Add a Simulation connection selector under Separate narration in both settings
  views, with Global / This chat scoping. Current connection remains the default.
- Route world preparation, optional audits/repairs and narration verification to
  the selected Chat Completion profile; keep prose and rewrites on the main connection.
- Resolve profile provider/model/preset parameters without switching ST settings.
  Preserve request decorators, explicit tools, local dice and provider retry handling.
- Freeze and validate routing for in-flight work and Resume; retain existing world
  updates and dice when narration fails. Export safe per-stage connection details.
- Add an optional API-key entry in the Control Panel using ST's server key store;
  keep raw credentials out of extension settings, chat metadata and private exports.
- Check the UI against original SillyTavern 1.19.0 resources. This is a local
  technical build, not a published GitHub release.

## 1.19.1 — 2026-11-08 — Separate narration history processing

- Replace backtracking-based reasoning-tag removal with a forward-only scan to
  avoid quadratic processing of repeated, unclosed tags in compatibility history.
- Preserve private-reasoning exclusion and public history without truncating input.
- Add regression coverage for reasoning tags, malformed input and long interrupted
  private sections. This is a local technical build, not a published GitHub release.

## 1.19.0 — 2026-11-06 — Settings layout

- Move Contextual choice rolls below Separate narration and above Private Turns
  in both settings views. Give it a standalone Control Panel section with the same
  dividers and spacing as the adjacent options. No instruction or simulation changes.
- Promote the approved local 1.18.1 layout to release 1.19.0 and restore release
  auto-update metadata.

## 1.18.0 — 2026-11-06 — Contextual choice rolls

- Add an independent, default-off contextual resolution instruction layer using
  the existing `RollBlackboardDice` tool. Apply it to meaningful local choices and
  NPC reactions as well as larger decisions, after established causes and mechanics.
- Require pre-roll grounded alternatives and coarse likelihood weights; distinguish
  genuine open possibilities from model uncertainty. Preserve decisions, closed
  contents, preparation timing, player agency and deterministic off-screen procedures.
  No positive/negative outcome quota or per-line randomization.
- Add synchronized native/Control Panel switches, Global/This chat scope and a
  separate read-only instruction preview without rewriting quality or campaign text.
- Freeze enabled policy text and aspect criteria in private work/reports; preserve
  actual receipts and existing no-new-dice review/repair/narration boundaries.
  Disabled defaults retain old checkpoint compatibility; changed policies reject resume.
- Validate with 558 automated tests, stock-host API checks and real desktop/320px
  UI checks on an isolated fixture. Private-flow tests use actual local dice with
  a simulated provider; real-model semantic adherence remains to be evaluated.
- Promote local 1.17.1 to release 1.18.0 without runtime changes and restore release
  auto-update metadata. The optional policy remains off by default.

## 1.17.0 — 2026-11-06 — Built-in dice

- Add dependency-free `RollBlackboardDice` with unbiased browser crypto randomness
  for Standard, Light/Heavy Private Turns and Separate narration preparation.
- Support signed mixed NdS formulas, arbitrary bounded sides, keep/drop, exploding
  dice, advantage/disadvantage and numeric/symbolic custom faces with duplicate weights.
  Retain every draw, per-die chain, kept/dropped selection and final modifier.
- Add an accessible manual dice panel via the wand, native settings and Control
  Panel. Rolls remain local until explicitly appended to the user's existing input;
  no automatic reply, board write, duplicate append or cross-chat reuse.
- Validate the complete request before randomness. Preserve uncertain partial rolls
  and block automatic rerolls across retries/resume; never complete a capped chain
  with an invented remaining face or silently accept a truncated result.
- Preserve old `RollTheDice` ownership and binding receipts. Update current prompt
  sources and retain exact prior built-ins for migration without editing custom text.
- Keep symbolic labels and full custom face lists out of public tool journals;
  retain full evidence in private reports. Support provider-portable string face
  schemas with explicit numeric/symbolic interpretation.
- Validate with 544 automated tests, real browser-crypto UI checks at desktop/320px,
  and stock-host integration without a dice extension. A real-model Standard-mode
  check confirmed one autonomous gameplay roll and five explicit OOC tool tests,
  with correct face selection/totals and no world changes during the OOC tests.
  Live coverage does not establish every private workflow or statistical fairness.
- Promote the tested local 1.16.1 build to release 1.17.0 without runtime changes;
  restore release auto-update metadata. Finish or export pending work before updating;
  continuing an old checkpoint requires its original instruction version/settings.

## 1.16.0 — 2026-11-01 — Separate narration

- Add optional **Separate narration (preset compatibility)** in native settings and
  Control Panel. It defaults to off, independently of Private Turns and Global/This chat.
- Separate Blackboard world preparation from procedural preset instructions. The
  executor resolves time, resources and dice; one tool-free narrator uses the original
  preset to present that outcome, without a second simulation or duplicate tool calls.
- Check final outcomes, player agency, disclosure and required formatting separately.
  Grounded findings allow up to two presentation rewrites without new dice or world time.
- Keep internal tool continuations outside chat history. Publish one final answer
  with one rollback snapshot; apply a deferred background only after successful review.
- Checkpoint preparation, narration and received review reports. Resume reuses completed
  stages; exports include narration, findings and retries. Browser-local recovery
  requirements also apply when Private Turns reviews are disabled.
- Add structural support for FF 5.4's trailing Internal States tracker and a complete
  prior-tracker reference. Place the tool journal before the required HTML suffix.
- Keep hidden reasoning/tracker data out of supplemental disclosure evidence. Objective
  world facts do not by themselves authorize revealing secrets in narration or trackers.
- Align the Slice of life option label across the registry and both interfaces.
- Validate with 516 automated tests, isolated desktop/mobile UI checks, stock-host
  integration checks and eight completed real-model play turns. Full FF gameplay
  compatibility is not established; world-state consistency still depends on the model.
- The clean separate workflow adds narration and its check after preparation/reviews.
  Tool continuations, retries and rewrites may add calls; requests are not streamed.
  Existing users retain the ordinary workflow unless they enable the new option.

## 1.15.0 — 2026-10-18 — Campaign direction and game profiles

- Add independent Relationships & Social focus for relevant dispositions, memories,
  knowledge and directed relationships, with depth following the selected quality.
- Add separate campaign styles (Deductive, Adventure, Social intrigue, Exploration,
  Survival and Everyday life), Balanced/Grimdark/Hopeful tones and Concise/Evocative
  narration. Choices guide undefined preparation without imposing player roles,
  changing established facts, widening quality horizons or adding review stages.
- Separate genre and prose direction from all supported quality sources. Keep
  neutral quality, selected game mechanics, optional layers, execution and automatic
  backgrounds independently composed; preserve exact recognized historical presets
  and arbitrary user-edited sources. Expose the complete saved composition in the UI.
- Add mechanics profiles for Call of Cthulhu 7e, Pathfinder 2e Remaster, GURPS 4e,
  Cyberpunk RED, Vampire: The Masquerade V5 and Savage Worlds Adventure Edition,
  alongside Universal and D&D. Profiles add no setting lore or character conversion.
- Route all profiles through shared dice/source/choice rules. Only D&D has a built-in
  advancement calculator; other systems retain campaign-owned advancement records.
- Complete short Hero Point, Luck-cadence and Benny-pool procedures. Use recorded
  source authority for NET action budgets and Willpower recovery instead of invented
  tables. Default new CoC/GURPS campaigns to core scope while preserving explicit
  introductory sources; disclose CoC's closed-world Luck house convention.
- Remove compulsory faction alertness meters and invented influence levers from
  neutral preparation. Preserve established values and applicable response plans.
- Distinguish player-authored voluntary feelings/decisions from verified, bounded
  involuntary rules effects in quality, Social and review instructions.
- Check applicable positive style/tone preparation duties and narration conformance
  in existing Private Turns stages. Presentation-only repairs cannot rewrite facts.
- Align the supported earlier Ultra's current corridor, background boundaries,
  Social resolution and D&D off-screen initiative while preserving its depth policy.
- Store exact quality, game-profile, layer and review texts in private snapshot v2.
  Pre-update paused work remains preserved/exportable but cannot resume under changed
  instructions; finish it before updating or retain its original extension/settings.
- Preserve per-chat settings, branch snapshots, public replies and independent
  background operation. Development iterations were local; 1.15.0 is their first
  public release. Automated checks do not establish actual model rule mastery.

## 1.14.0 — 2026-10-17 — Chat-specific settings

- Choose Global defaults or This chat in both native settings and Control Panel.
  Existing chats inherit defaults until explicitly given an independent settings copy.
- Isolate game profile, fidelity/budgets, simulation, rollback, Private Turns,
  backgrounds and custom instructions per chat, stored in its metadata.
- Retain chat preferences when switching back to defaults; copy current defaults
  into an active local configuration only through the explicit reset action.
- Refresh controls, prompts and tools when switching chats. Reject stale settings
  actions while a different chat is still loading. Keep prompt drafts separate by scope.
- Branches inherit current chat settings; board rollback does not rewrite preferences.
- Keep scope bookkeeping outside private recovery fingerprints and freeze each
  private turn's effective settings. Identical settings preserve checkpoint compatibility.

## 1.13.1 — 2026-10-15 — Light reviews and durable private reports

- Public release of the Heavy/Light review selector and durable report export,
  including the changes developed in 1.13.0 below.
- Save the latest private report per account, character and chat in separate
  browser storage, including audit findings, revisions and final background status.
- Keep reports available after page reloads and chat switching; retain the last
  completion when a later attempt fails. Private details stay outside chat and prompts.
- Save the full report before publication and checkpoint cleanup. Storage failures
  preserve recovery data rather than silently losing the audit.
- Export explicitly marked summaries when only older public message statistics
  survive; missing audits and intermediate versions are never reconstructed.

## 1.13.0 — Heavy and Light Private Turns

- Added an independent review-mode selector in native settings and Control Panel.
  Heavy preserves the existing specialized audits, targeted repairs and verification.
- Light combines all audit aspects into one detection pass and one correction pass
  using recorded findings, without a subsequent model verification pass. Local
  validation and publication safeguards remain; tool continuations can add requests.
- Light findings retain affected record IDs and require corresponding evidence;
  unrelated board or prose edits cannot resolve an unchanged state defect.
- Private Turns enablement and diff/full revision history remain separate settings.
  Mode selection is retained when private execution is disabled.
- Recovery checkpoints and exports retain the selected review mode; old settings
  and checkpoints default to Heavy for compatibility.
- Developed and tested as a separate local copy; first published with 1.13.1.

## 1.12.1 — Minimal scrollbars

- First public release on 2026-10-13, including the full AGPL-3.0 license,
  `.gitignore`, installation and usage documentation, and this separate changelog.
- Thin muted thumbs and transparent tracks throughout custom panels.
- Hidden Chromium/WebKit arrow buttons; Firefox thin-scrollbar styling.

## 1.12.0 — Inline editing

- Pencil on every card, including unsectioned text; inline editor with Done, Cancel
  and Escape. Save changes or Ctrl/Cmd+S commits through normal validation.
- Exact source-range changes preserve neighboring formatting and fenced data.
- Shared drafts retain Copy, focus during statistics updates, chat isolation,
  closing/reopening retention and concurrent-update conflict protection.

## 1.11.0 — Cards and navigation

- Default Blocks view and complete Full text editor.
- Rounded category/tag pills and matching cards with colored outlines and inward glow.
- Searchable links, keyboard navigation and selected-card highlighting.
- Bounded link scrolling, wrapped long content, safe plain-text display and distinct
  targets for duplicate draft headers. View switching preserves the source.

## 1.10.0 — Shared workspace

- One inspector for wand, settings and `/blackboard`, paired with Control Panel on
  wide desktop screens; independent closing and narrow/mobile navigation.
- Control Panel wand entry, statistics, diagnostics and editing tools.
- Per-chat manual drafts with live updates for clean editors and conflict protection
  for unsaved edits. Drafts survive chat switching within the tab.

## 1.9.0 — Custom Control Panel

- Optional right-side settings panel with dark blue/cyan styling.
- Settings/Instructions tabs, fidelity cards, prompt editors and keyboard navigation.
- Standard/custom settings share handlers and saved values; prompt text remains
  a draft until Save. Narrow layouts and focus return supported.

## 1.8.3 — Warning background

- Warm dark `#262020` background for the red setup warning.

## 1.8.2 — Status panel appearance

- Dark setup and Private Turns panels, muted colored borders and inward glow.

## 1.8.1 — Setup checks

- Enable Simulation Blackboard master switch, preserving the `functionTool` key.
- Pre-generation setup panel with Check again, Enable settings and Disable Blackboard actions.
- Function-calling and system-prompt checks; cancellation and continuation without
  duplicating the user message. Native cached tool availability is refreshed.
- Background-only operation while simulation is disabled.
- English runtime UI/errors, preset-driven budget labels and browser capability
  checks for durable Private Turns, including LAN HTTP explanations.

## 1.8.0 — Rebuilt quality tiers

- Low, Mid and High rebuilt from Ultra v6's causal/time principles with smaller horizons.
- Board corridors: Low 1,000–2,000; Mid 2,000–4,000; High 4,000–8,000;
  Ultra 6,000–21,000 tokens.
- Lowering fidelity preserves existing possessions, progression and consequences.
- Generated sources, selection, reset and known-prompt migration use current presets.

## 1.7.3 — Wider Ultra horizon

- Ultra corridor expanded to 6,000–21,000 tokens with meaningful minimum coverage.
- Full actionable preparation through distance 2, structured distance 3 and relevant
  farther context. Expansion preserves closed contents and existing causes.
- Current board-size feedback in update receipts and private version packets.

## 1.7.2 — Ultra v6 default

- Ultra selection, initialization and reset use the separated v6 living-world base.
- Prompt synchronization rebuilds bundles and the Ultra export.
- Known v6 overrides resolve to current instructions; explicit legacy/custom sources retained.

## 1.7.1 — Independent backgrounds

- Background instructions/tool gating separated from known quality bases, across all tiers.
- Ordinary calls generate directly; private requests queue for after publication.
- Review/repair cannot generate images; arbitrary custom text is preserved.

## 1.7.0 — Detect, repair, verify

- Each aspect detects findings before a separate targeted repair and verification.
- Changed board/candidate facts invalidate affected approvals and route relevant rechecks.
- Grouped stage findings and invalidation logs in private checkpoints/exports.
- Checkpoint schema v4 migration preserves work, dice and issue history.
- Limits remain four repairs overall, two per aspect and 48 logical requests;
  resume does not reset budgets. Unresolved findings block publication.

## 1.6.2 — Independent Private Turns

- Checkbox controls private execution at every fidelity, including Low/Mid.
- Standard/private instructions separated from quality and game profiles.
- New installations start in ordinary mode; migration preserves prior effective mode.
- Fidelity changes no longer silently toggle Private Turns.

## 1.6.1 — Game profiles

- Universal and D&D 5e selector, separating quality rules from game-specific instructions.
- Campaign-owned Universal progression without automatic D&D calculations.
- Profile preview and exact-known-prompt migration, preserving arbitrary custom text.
- Global profile changes retain snapshots; paused turns require matching settings to resume.

## 1.6.0 — Persistent findings

- Stable issue IDs/history, retained parseable findings and explicit resolution evidence.
- Reviewer task separated from campaign reference context, using the configured model.
- Actor/process-owner bundles, before/after evidence and JSON-aware excerpt matching.
- Checkpoint migration and diagnostic exports without findings in chat/vector memory.

## 1.5.0 — Focused audits

- Separate requests for time/actors, facts/resources, reachable space and final answer.
- Current board, selected revision history, dice and focus-specific targets supplied to audits.
- Evidence/coverage validation, bounded repairs, format retries and saved pauses.
- Audit history, candidate versions and stage reports in private exports.

## 1.4.1 — Dice compatibility

- Cosmetic formula whitespace normalized before invoking installed RollTheDice.
- Empty results treated as errors; confirmed rolls binding; unknown outcomes pause
  rather than trigger an automatic reroll.
- Safe recovery of unambiguous legacy empty-dice checkpoints before later work.

## 1.4.0 — Recovery

- Durable IndexedDB checkpoints for context, revisions, dice, pending work and review counters.
- Bounded temporary-provider retries with countdown, Pause and Resume.
- Reload/resume without a duplicate action or deliberate replay of confirmed tools.
- Original chat/branch/settings checks and conservative uncertain-tool handling.

## Earlier standalone private-cycle work

Historical standalone notes documented staged review/publication through stock
SillyTavern prompt-building and reply-saving APIs, without a core patch or server
plugin. Tool journals exposed confirmed dice and background status. Those notes
also documented interceptor/streaming compatibility limits and removal of
experimental 1.2.x core hooks. No additional version number is assigned here
because those notes did not identify one for every change.

## 1.1.0 — Progression and state integrity

- Ultra v5 prompt with explicit progression and a validated XP ledger.
- Calculated totals, level eligibility, proficiency, corrections and sheet advancement.
- Actual-content STALE ages, cold-start/expansion distinction and token monitoring.
- Atomic multi-block validation and safeguards against silent loss of existing block IDs.
- Board/age snapshots for deletion, swipes and branches; redacted tool-message display.
- Inspector and explicit user commands for deliberate manual correction/clearing.

Later versions supersede earlier review sequencing, defaults and prompts. Automated
workflow checks do not prove the model's simulation quality.
