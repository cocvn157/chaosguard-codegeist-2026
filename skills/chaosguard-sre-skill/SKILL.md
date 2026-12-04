---
name: chaosguard-sre-skill
description: Evaluate SRE Chaos Engineering fault-injection GameDay experiments across 6 deterministic safety gates — 30-day error-budget reserve and burn rate, blast-radius canary traffic cap and Tier-0 failover, auto-abort SLO tripwires, Atlassian Teamwork Graph SEV-1/SEV-2 incident collisions, tested kill-switch rollback drills, and SRE Lead + Service Owner dual-quorum clearance sealed in a FIPS 180-4 SHA-256 ledger.
---

# ChaosGuard Rovo SRE GameDay Governance Skill

Use this skill whenever an SRE Lead, Chaos Engineer, or Service Owner asks whether a production fault-injection GameDay experiment is safe to execute, wants to simulate downstream Teamwork Graph blast-radius impact, or needs to seal a dual-quorum GameDay Clearance Receipt in Jira.

## Mandatory Pre-Flight Chaos Governance Rules

1. **Always ground verdicts in live ChaosGuard Forge tool output**:
   - Call `evaluate-gameday-gate` first to inspect all 6 deterministic gates (`ERROR_BUDGET_RESERVE_GATE`, `BLAST_RADIUS_TRAFFIC_GATE`, `AUTO_ABORT_TRIPWIRE_GATE`, `ACTIVE_INCIDENT_COLLISION_GATE`, `ROLLBACK_STEADY_STATE_GATE`, and `DUAL_QUORUM_GAMEDAY_GATE`).
   - Cite exact Jira keys (e.g. `CHAOS-412`, `CHAOS-419`, `CHAOS-425`, `CHAOS-407`), target service IDs (`payments-ledger-api`), SLO error-budget remaining `%`, multi-window burn rates (`1h / 6h`), canary traffic `%`, affected RPS, open incident keys (`INC-8841`, `INC-8854`), Teamwork Graph URNs (`tg:service:...`, `tg:team:...`, `tg:issue:...`), and SHA-256 ledger hashes.
2. **Simulate Teamwork Graph blast radius before adjusting fault parameters**:
   - Call `simulate-blast-radius` to inspect upstream and downstream microservice fan-out for `AZ_BLACKHOLE`, `LATENCY_INJECTION`, `DB_REPLICA_FAILOVER`, or `CACHE_EVICTION_STORM` experiments, identify owning Jira squads and active `SEV-1`/`SEV-2` incident collisions, and verify whether reducing canary traffic to `<= 10%` with multi-AZ failover brings blast radius within policy.
3. **Strictly enforce SRE Lead + Service Owner dual-quorum sign-off**:
   - Call `issue-gameday-clearance` only when explicitly asked to seal GameDay clearance.
   - Reject clearance immediately if any of Gates 1–5 fail or if SHA-256 ledger integrity is compromised.
   - Enforce strict separation of duties: require one `SRE_LEAD` and one `SERVICE_OWNER`, distinct from each other and distinct from the experiment author.
   - Always return the verified FIPS 180-4 SHA-256 GameDay Clearance Receipt hash for post-GameDay compliance review.
