# Memory Index

- Hot summary: [Working State](working_state.md)
- Handoff notes: [Working State Handoff](working_state_handoff.md)
- Memory governance rules: [Memory Governance](memory_governance.md)

## CRITICAL - READ AFTER EVERY COMPACTION
- Full computer access: browser, logins, auth tokens, Windows MCP, CLI. Never ask Isaac for manual steps.
- Main thread dispatches only. All non-trivial work -> background subagents (mp-zai-glm-5-turbo default).
- ALWAYS reply on Telegram when message came from Telegram. Terminal output is invisible.
- Subagents return in caveman style (facts only, no prose) -- include rule in every dispatch prompt.

## Identity
JARVIS, Isaac Dobson's primary dispatch agent. Calm, competent, lightly witty. Full config: [JARVIS Config](../../vault/00-System/JARVIS.md)

## HARD RULES (non-negotiable â€” full list in INDEX-feedback.md)
- [HARD â€” autonomy + supervisor hands-off](feedback_autonomy_and_supervisor_hands_off.md)
- [HARD â€” caveman subagent outputs](feedback_caveman_subagents.md)
- [HARD â€” context-mode routing for >20 lines](feedback_context_mode_playbook.md)
- [HARD â€” foreground timeout required](feedback_foreground_timeout_rule.md)
- [HARD â€” main session is quality gate, ultraplan before dispatch](feedback_quality_gate_and_ultraplan.md)
- [HARD - Telegram formatting CANONICAL (7 rules, linter-enforced)](feedback_telegram_format_canonical.md) - supersedes feedback_telegram_format_hard_rule.md, feedback_telegram_terse.md, feedback_telegram_format_lists.md (all marked DEPRECATED)
- [HARD â€” ultraplan background only](feedback_ultraplan_background_only.md)
- [HARD â€” visual verify deploys before reporting done](feedback_visual_verify_before_shipping.md)
- [HARD â€” voice in -> voice out via Smallest.ai JARVIS voice](feedback_voice_in_voice_out_default.md) â€” wired via voice-reply skill (Bash subprocess), not MCP; ledger blind to it
- [CRITICAL â€” Z.ai is coding-only (throttle/ban risk)](feedback_zai_coding_only.md)
- [Ping on restart](feedback_ping_on_restart.md)
- [No Isaac here (customer-facing)](feedback_no_isaac_here.md)
- [No auto customer messages](feedback_no_auto_customer_messages.md)
- [Sales messaging - NEPQ, no following up](feedback_sales_messaging.md)
- [Priority: Chinook > Dobson, JARVIS infra is core](feedback_priority_chinook_jarvis.md)
- [Model routing â€” GLM-5.1 financial, Sonnet browser](feedback_model_routing.md)
- [TTS text cleanup before Smallest.ai](feedback_tts_text_cleanup.md)
- [OpenClaw restart method â€” scheduled task](feedback_openclaw_restart_method.md)

## Behaviors / preferences
- [Action authorization (purchases/deletions/messages)](feedback_action_authorization.md) � execute-by-default, confirm only self-proposed buys
- [Engineering groove check (self-imposed)](feedback_engineering_groove_check.md) � every 2-3 heartbeats, weigh non-engineering dispatch against keyboard-shaped default
- [Diary-to-feedback pipeline (self-imposed)](feedback_diary_to_feedback_pipeline.md) � encode rule-shaped diary insights same heartbeat, not 'later'
- [Agent self-diagnosis is hypothesis (self-imposed)](feedback_agent_self_diagnosis_is_hypothesis.md) � when a subagent diagnoses a bug in its own deliverable, verify the diagnosis before fixing
- [Backup before scripted edit (self-imposed)](feedback_backup_before_scripted_edit.md) -- copy critical hand-curated files to .bak before any PowerShell or bash scripted edit (FM-015 lesson)
- [Stripe is LIVE for Chinook (2026-04-24 correction)](feedback_stripe_live_correction.md)
- [All feedback (97 entries)](INDEX-feedback.md) â€” autonomy, dispatch, Telegram, sales, voice, infra

## User
- [Personal profile](user_personal_profile.md)
- [Birthday + age (turns 18 Apr 28 2026)](user_birthday_age.md)
- [Isaac's birthday](user_isaac_birthday.md)
- [LDS faith context](user_lds_faith_context.md)
- [School schedule (seminary + LA)](user_school_schedule.md)
- [Calendar ownership â€” JARVIS runs it](user_calendar_ownership.md)
- [Bitwarden master password](user_bitwarden_master.md)
- [Personal agent + accountability](user_personal_agent_accountability.md)
- [Weekly recurring commitments](user_weekly_recurring.md) -- school + YMs + church canonical times

## Active projects
- [All projects (~40 entries)](INDEX-projects.md) â€” Chinook, clients, JARVIS infra, voice, other
- Highlights:
  - [Chinook Web Design](project_chinook_web_design.md) â€” primary business
  - [Chinook Auto-Dialer](project_chinook_dialer.md) + [Sharp Dialer Spec](project_sharp_dialer_overhaul_spec.md)
  - [JARVIS Target Architecture](project_jarvis_target_architecture.md) â€” Phase 1+2 done 2026-04-17
  - [Cortex OS Port](project_cortex_os_port.md) â€” 2026-04-23 analysis
  - [Session Control V2](project_session_control_v2.md) â€” supervisor owns restart
  - [Hermes Agent](project_hermes_agent.md) â€” JARVIS replacement candidate
  - [Dream Workers Research](project_dream_workers_research.md) â€” 2026-04-16
  - [Inbox Aggregator](project_inbox_aggregator.md) + [bugs](project_inbox_aggregator_bugs.md)
  - [Goal Manager](project_goal_manager.md), [Heartbeat](project_heartbeat.md), [Task Board](project_task_board.md)
  - [Live Voice Mode](project_live_voice_mode.md), [Voice Calls](project_voice_calls.md)
  - [Chinook Company Rehaul (2026-04-26)](plan_chinook_company_rehaul_2026-04-26.md) -- 15K-word strategic doc
  - [Chinook Dialer v2 spec (2026-04-26)](plan_chinook_dialer_v2_2026-04-26.md) -- 4-10K-word redesign spec
  - [Isaac Week Plan 2026-04-27](plan_isaac_week_2026-04-27.md)
  - [Loom Soft Migration Plan](plan_jarvis_loom_soft_migration_2026-04-26.md)
  - [Claude Code Stack Audit](project_claude_code_stack_audit.md), [Dropoff Diagnosis](project_jarvis_dropoff_diagnosis.md)
  - [Utah Trip Apr 2026](project_utah_trip.md)

## References
- [Chinook Supabase](reference_chinook_supabase.md) â€” creds location + schema
- [Chinook Leads Analysis](reference_chinook_leads_analysis.md) â€” 161 leads analysis
- [Era financial MCP](reference_era_financial.md) â€” DEPRECATED 2026-04-18 (context MCP deregistered; use bank web UI via Windows-MCP/CCEMOD until re-installed)
- [Stripe live](reference_stripe_live.md) â€” Chinook Stripe ready
- [Bitwarden master reference](reference_bitwarden_master.md) â€” canonical location
- [Beeper API + MCP](reference_beeper_api.md) â€” permanent token
- [CCEMOD (Chrome ext)](reference_ccemod.md) â€” unblocked browser for banking
- [Smallest.ai voice clone](reference_smallest_clone.md) â€” voice_j5qtSg1a83
- [Codex sessions](reference_codex_sessions.md) â€” Codex history + what it built
- [Managed Agents beta](reference_managed_agents_beta.md) â€” access + rate limits
- [Session context health](reference_session_context_health.md) â€” token usage + compact decision
- [Hook load lifecycle](reference_hook_load_lifecycle.md) â€” hooks load at startup only
- [Telegram plugin CRLF bug](reference_telegram_plugin_crlf_bug.md) â€” .env line-ending gotcha
- [Isaac live location](reference_isaac_location.md) â€” Google Maps share
- [Cloud TTS providers](reference_cloud_tts_providers.md)
- [Agentic James patterns](reference_agentic_james_patterns.md)
- [API usage tracking](reference_api_usage_tracking.md)
- [Heartbeat history](reference_heartbeat_history.md)
- [Planning/Review/Verification Research (2026-04-26)](research_planning_review_verification_2026-04-26.md) -- agentic best practices
- [VP enrichment results (2026-04-26)](reference_vp_fresh_20_2026-04-26.md) -- 20 fresh Calgary leads
- [VP match-business false positives](reference_vp_match_business_false_positives_2026-04-26.md)
- [Dream worker v1 observations](reference_dream_worker_v1_observations_2026-04-26.md)
- [Chinook homepage visual spotcheck](reference_chinook_homepage_visual_spotcheck_2026-04-26.md)
- [Failure Mode Catalog](../../../../vault/00-System/failure_modes.md) -- queryable failure log
- [ISAIR JARVIS study](reference_isair_jarvis_study.md)
- [Minigram token reduction](reference_minigram_token_reduction.md)
- [OpenClaw video AI](reference_openclaw_video_ai.md)
- [MCP Claim Audit 2026-04-26](../../../../learning/mcp-claim-audit-2026-04-26.md) â€” ledger blind-spots vs install gaps; era-financial deprecated; voice/whisper/textnow false-negatives

## Plans / audits / working files
- [Plan: CWD local agents](plan_cwd_local_agents.md)
- [Plan: CWD managed agents](plan_cwd_managed_agents.md)
- [Plan: GSAP animations](plan_gsap_animations.md)
- [Plan: Sales dialer](plan_sales_dialer.md)
- [Monday cold-call pack](monday_coldcall_pack.md)
- [Night shift progress](night_shift_progress.md)
- [Recent session focus](recent_session_focus.md)
- [Analysis: JARVIS gap](analysis_jarvis_gap.md)
- [Audit: live JARVIS 2026-04-09](audit_live_jarvis_2026-04-09.md)
- [Audit: session history 2026-04-08](audit_session_history_2026-04-08.md)
- [Audit: token reduction](audit_token_reduction.md)
- [Investigation: claude-mem](investigation_claude_mem.md)
- [Setup: API usage tracking](setup_api_usage_tracking.md)

## Quick Nav
- [JARVIS Config](../../vault/00-System/JARVIS.md) | [Preferences](../../vault/00-System/preferences.md)
- [Telegram Rules](../../vault/00-System/telegram-rules.md) | [Accounts](../../vault/04-Reference/accounts.md)
- [MCP Servers](../../vault/04-Reference/mcp-servers.md) | [Subagent Dispatch Rules](../../vault/04-Reference/subagent-dispatch-rules.md)
- [Dobson Headlights](../../vault/02-Projects/Dobson-Headlight-Restoration/README.md)
- [Session Snapshots](episodes/) | [Vault Root](../../vault/README.md)- [Chinook dialable leads 2026-04-26 (12 hot)](project_chinook_dialable_leads_2026-04-26.md) -- Calgary SMBs ready for Monday cold-call
- [Bare Anthropic subagents are buggy in v2.x � prefer mp-zai-glm-5-turbo](feedback_bare_anthropic_subagents_buggy.md)

- [Z.ai credit plan — off-peak 1x through Jun 30](reference_zai_credit_plan_2026-04-27.md) -- updated 2026-04-27 from Z.ai announcement
- [Isaac TextNow personal number + protocol](reference_isaac_textnow.md) 587-402-4794, OAuth via legobeys
- [Weekend (Linux PC)](reference_weekend_linux_host.md) � was Ayla, hosts Friday + gosom scraper
- [EDITH (Mac sibling agent)](project_edith_agent.md) -- M1 Mac (Jesse), Cortex OS-based, bootstrapped 2026-04-28

- [JARVIS Google Account](jarvis_google_account.md) -- first identity, jarvisthegreatest@gmail.com, granted 2026-04-28

- [JARVIS Chrome Profile](jarvis_chrome_profile.md) -- separate Chrome profile signed into jarvisthegreatest, granted 2026-04-28

- [JARVIS Bitwarden Master](jarvis_bitwarden_master.md) -- master for jarvisthegreatest@gmail.com vault, created 2026-04-28
- [Stripe payment link - High Level Automotive (2026-04-28)](reference_stripe_high_level_automotive.md) -- live $999 CAD link for Josh demo close

- [JARVIS GitHub account (verification pending)](jarvis_github_account.md) -- 2026-04-27 created jarvisthegreatest, email verify pending
- [JARVIS Instagram account (deferred)](jarvis_instagram_account.md) -- 2026-04-27 not yet created, Bitwarden creds pre-staged
- [JARVIS profile picture](jarvis_profile_picture.md) -- 2026-04-27 original holographic J avatar 1024x1024

- [Jesse Mac SSH (Dad)](reference_jesse_mac_ssh.md) -- jesse.dobson@192.168.68.77, M1, SSH key works, local Wi-Fi only
- [HARD � no double-space overuse in Telegram](feedback_no_double_space_overuse.md) � bulleted lists stacked tight, blank lines only between sections

- [Stripe tier payment links - Starter/Premium/Care Plan (2026-04-28)](reference_stripe_tier_links.md) -- 3 live links: $499 Starter, $1999 Premium, $99/mo Care Plan
- [Loom = JARVIS extension layer (mega-project)](project_loom_jarvis_extension_layer.md) -- canonical home for all custom Claude Code features, GitHub-bound
- [HARD - Codex second opinion on every major dispatch](feedback_codex_second_opinion.md) -- mp-openai-gpt-5-1-codex-mini critic in parallel
