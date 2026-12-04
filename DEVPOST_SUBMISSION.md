# Atlassian Codegeist 2026 Submission — ChaosGuard Rovo

- **App Name:** ChaosGuard Rovo
- **Primary Track:** Track 1 — Apps for Software Teams (`$120,000` cash prize pool)
- **Bonus Categories Targeted (`$1,500` each):**
  - Best Rovo Agent & Skill (`rovo:agent` + `rovo:skill`)
  - Best Rovo MCP Server Integration (`rovo:mcp` + `webtrigger` MCP JSON-RPC 2.0 endpoint + 3 typed Forge `action` modules)
  - Best Teamwork Graph Integration (`read:graph:issue:jira`, `read:graph:issue-comment:jira`, `read:graph:issue-remote-link:jira`, `read:graph:project:jira`, `read:graph:page:confluence`, `read:graph:team:atlassian`, `read:graph:user:atlassian`)
- **Submission Deadline:** December 23, 2026 (`03:00 VN`)

## Problem Statement

Engineering and SRE organizations coordinate production Chaos Engineering GameDays (`AZ Blackhole`, `Latency Injection`, `DB Read-Replica Failover`, `Cache Eviction Storm`) through Jira issues, yet Jira provides zero deterministic enforcement of reliability guardrails before fault injection begins. Launching a `35%` canary AZ blackhole against a `Tier-0` payments service while 30-day error budget is down to `14.2%` (`3.4x` fast burn), without multi-AZ failover verified, without an armed auto-abort SLO tripwire, or while a downstream Teamwork Graph squad is actively mitigating an open `SEV-1` incident (`INC-8841`) turns a planned resilience drill into a customer-facing outage.

## What ChaosGuard Rovo Delivers

1. **Deterministic 6-Gate SRE GameDay Interlock (`jira:issuePanel` + `jira:globalPage`):**
   - Evaluates fault-injection experiments across 6 hard gates (`ERROR_BUDGET_RESERVE_GATE`, `BLAST_RADIUS_TRAFFIC_GATE`, `AUTO_ABORT_TRIPWIRE_GATE`, `ACTIVE_INCIDENT_COLLISION_GATE`, `ROLLBACK_STEADY_STATE_GATE`, `DUAL_QUORUM_GAMEDAY_GATE`), producing an auditable verdict (`BLOCKED`, `HOLD_FOR_QUORUM`, `CLEARED_FOR_GAMEDAY`) and `0–100` readiness score.
2. **Interactive SVG Service-Topology Blast-Radius Map & 30-Day SLO Burn Gauge:**
   - Visualizes upstream ingress, the fault-injection target slice, and downstream Atlassian Teamwork Graph microservices with owning Jira squads, projected impacted RPS, p99 latency deltas, and live crimson `SEV-1`/`SEV-2` collision badges (`INC-8841`, `INC-8854`).
   - Built-in **1-Click Deterministic Remediations** let SRE operators shift to a healthy SLO window (`68.4%` reserve, `0.8x` burn), tune canary traffic (`35% -> 5%`) with multi-AZ failover, arm auto-abort SLO tripwires (`p99 <= 340 ms`, `5xx <= 0.5%`, `10 min` cap), verify `SEV-1` resolution, and record a tested `12s` kill-switch drill (`< 30s`) while watching every edge and gauge transition live.
3. **SRE Lead + Service Owner Dual-Quorum Sign-Off Desk:**
   - Hardware-style safety interlock remains locked until all 5 technical gates pass and SHA-256 ledger verification succeeds. Enforces strict Separation of Duties requiring two distinct signers (`SRE_LEAD` + `SERVICE_OWNER`), explicitly blocking experiment author self-approval, and exporting Markdown briefs and Atlassian Document Format (ADF v1) Jira comments.
4. **Rovo Agent (`ChaosGuard SRE Co-Pilot`), Rovo Skill, Jira Trigger & MCP JSON-RPC 2.0 Server:**
   - Exposes `evaluate_gameday_gate`, `simulate_blast_radius`, and `issue_gameday_clearance` through `rovo:mcp`, 3 typed Forge `action` modules, an HTTP POST `webtrigger` implementing JSON-RPC 2.0 (`initialize`, `tools/list`, `tools/call`), and a live interactive MCP Drawer inside the Control Room UI.
5. **FIPS 180-4 SHA-256 Tamper-Evident GameDay Audit Ledger:**
   - Hash-chains every experiment registration, parameter remediation, Jira lifecycle trigger sync, and dual-quorum clearance receipt in `@forge/kvs`, complete with an interactive **Tamper Drill** demonstrating immediate fail-closed `BLOCKED (0/100)` enforcement.

## Forge Deployment Steps (Shared 90-Day Developer Site — PowerShell)

ChaosGuard Rovo ships with a synthetic placeholder app ID (`ari:cloud:ecosystem::app/00000000-0000-4000-8000-000000000000`) and deploys cleanly alongside other apps on your shared 90-day Atlassian developer site:

```powershell
# 1. Authenticate Forge CLI (skip if already signed in)
forge login

# 2. Build Custom UI bundle, run 83 Vitest tests & Forge AST lint
npm.cmd run build
npx.cmd vitest run
npm.cmd run validate:manifest

# 3. Register a new Forge App ID into manifest.yml, deploy, and install into Jira
forge register --name "ChaosGuard Rovo"
forge deploy -e development
forge install --site <your-90day-site>.atlassian.net --product jira --environment development
```

## Links

- **GitHub Repository:** https://github.com/cocvn157/chaosguard-codegeist-2026
- **Live Standalone App (GitHub Pages):** https://cocvn157.github.io/chaosguard-codegeist-2026/
- **HD Demo Video (Direct CDN):** https://cdn.jsdelivr.net/gh/cocvn157/chaosguard-codegeist-2026@media/chaosguard-demo.mp4
