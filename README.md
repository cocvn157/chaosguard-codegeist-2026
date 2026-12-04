# ChaosGuard Rovo

**Deterministic SRE Fault-Injection GameDay Blast-Radius, Error-Budget Burn-Rate Gate, Auto-Abort SLO Tripwire, Teamwork Graph Dependency Mapper, and Dual-Quorum Clearance Ledger on Atlassian Forge.**

Built for **Atlassian Codegeist 2026** (Track 1: Apps for Software Teams + Best Rovo Agent/Skill, Best Rovo MCP Server, and Best Teamwork Graph Integration).

- **Live Standalone App (GitHub Pages):** https://cocvn157.github.io/chaosguard-codegeist-2026/
- **HD Demo Video (`1280×720`, 30fps H.264):** https://cdn.jsdelivr.net/gh/cocvn157/chaosguard-codegeist-2026@media/chaosguard-demo.mp4
- **GitHub Repository:** https://github.com/cocvn157/chaosguard-codegeist-2026

![ChaosGuard Rovo SRE Control Room](demo/screenshot.png)

---

## Why ChaosGuard Rovo

Production Chaos Engineering GameDays (`AZ Blackhole`, `Latency Injection`, `DB Read-Replica Failover`, `Cache Eviction Storm`) are planned and tracked in Jira tickets, yet Jira has no deterministic pre-flight interlock preventing engineers from injecting faults when an SLO error budget is already depleted, when a blast radius exceeds canary caps without multi-AZ failover, when an auto-abort tripwire is missing, or when a downstream squad is actively fighting a `SEV-1` incident.

**ChaosGuard Rovo** embeds a deterministic, fail-closed 6-gate SRE safety interlock directly into **Jira Issue Panels**, a **Jira Global Control Room**, **Atlassian Rovo Agent + Skill**, an **Atlassian Forge MCP JSON-RPC 2.0 Server**, and **Atlassian Teamwork Graph**.

---

## Six Deterministic SRE GameDay Safety Gates

| # | Gate ID | Deterministic Enforcement Policy |
|---|---|---|
| 1 | `ERROR_BUDGET_RESERVE_GATE` | Blocks fault injection if 30-day remaining SLO error budget `< 25.0%` or active multi-window burn rate (`max(1h, 6h)`) `> 2.0x`. |
| 2 | `BLAST_RADIUS_TRAFFIC_GATE` | Blocks experiments exceeding `<= 10%` production canary traffic or targeting/fanning into any `Tier-0` service without verified multi-AZ regional failover. |
| 3 | `AUTO_ABORT_TRIPWIRE_GATE` | Requires an armed automatic halt tripwire enforcing tier p99 latency ceiling, 5xx error ratio cap `<= 1.0%`, and maximum fault duration `<= 15 min`. |
| 4 | `ACTIVE_INCIDENT_COLLISION_GATE` | Traverses upstream, target, and downstream Atlassian Teamwork Graph nodes and blocks if any linked Jira squad has an open `SEV-1` or `SEV-2` incident (`SEV-3` tracked as non-blocking advisory). |
| 5 | `ROLLBACK_STEADY_STATE_GATE` | Requires a verified pre-flight steady-state metric hypothesis, executable kill-switch command, and tested dry-run recovery strictly `< 30s`. |
| 6 | `DUAL_QUORUM_GAMEDAY_GATE` | Hardware-style interlock locked until Gates 1–5 pass and SHA-256 ledger integrity verifies. Enforces strict Separation of Duties requiring distinct `SRE_LEAD` + `SERVICE_OWNER` identities (blocking experiment author self-approval) and sealing a FIPS 180-4 SHA-256 GameDay Clearance Receipt. |

---

## Atlassian Forge Architecture (`manifest.yml`)

- **`jira:issuePanel` (`chaosguard-issue-panel`) & `jira:globalPage` (`chaosguard-control-room`)**: Custom UI SRE Daylight Control Room (`static/dist/`) backed by Forge `@forge/resolver` + `@forge/kvs`.
- **`rovo:agent` (`chaosguard-sre-copilot`) & `rovo:skill` (`chaosguard-sre-skill`)**: Grounded SRE governance agent wired to `skills/chaosguard-sre-skill/SKILL.md`.
- **`rovo:mcp` (`chaosguard-mcp-server`), 3 Typed `action` Modules & HTTP `webtrigger` (`chaosguard-mcp-webtrigger`)**:
  - `evaluate_gameday_gate` (`evaluate-gameday-gate`)
  - `simulate_blast_radius` (`simulate-blast-radius`)
  - `issue_gameday_clearance` (`issue-gameday-clearance`)
  - Supports MCP JSON-RPC 2.0 `initialize`, `tools/list`, and `tools/call`.
- **Jira Lifecycle `trigger` (`chaosguard-issue-gameday-trigger`)**: Re-evaluates GameDay tickets on `avi:jira:created:issue` and `avi:jira:updated:issue`, appending signed `JIRA_TRIGGER_SYNCED` audit entries.
- **Atlassian Teamwork Graph Scopes**: `read:graph:issue:jira`, `read:graph:issue-comment:jira`, `read:graph:issue-remote-link:jira`, `read:graph:project:jira`, `read:graph:page:confluence`, `read:graph:team:atlassian`, `read:graph:user:atlassian`.
- **FIPS 180-4 SHA-256 Tamper-Evident Audit Ledger**: Synchronous pure-TypeScript SHA-256 hash chain with interactive **Tamper Drill** verifying fail-closed `BLOCKED (0/100)` defense.

---

## Local Development, Verification & Forge Deployment

```powershell
# Install dependencies
npm.cmd install

# TypeScript strict check (0 errors)
npx.cmd tsc --noEmit

# Run 83 Vitest unit & protocol tests
npx.cmd vitest run

# Build Forge Custom UI & standalone static bundle (static/dist/)
npm.cmd run build

# Validate Atlassian Forge manifest.yml schema & client-side AST lint (0 errors, 0 warnings)
npm.cmd run validate:manifest
```

### Deploy to Your Atlassian Forge 90-Day Developer Site

```powershell
forge login
forge register --name "ChaosGuard Rovo"
forge deploy -e development
forge install --site <your-90day-site>.atlassian.net --product jira --environment development
```

---

## License

MIT License — see [LICENSE](LICENSE).
