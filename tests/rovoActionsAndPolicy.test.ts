import { describe, expect, it, vi } from 'vitest';
import {
  attachAutoAbortTripwire,
  evaluateGameDayGate,
  remediateErrorBudgetWindow,
  resolveIncidentCollision,
  simulateBlastRadius,
  tuneBlastRadius,
  verifyRollbackAndSteadyState
} from '../src/engine/chaosGuardEngine';
import { APPROVER_DIRECTORY, cloneExperiments, findExperimentByKeyOrId } from '../src/engine/fixtures';

// Mock Forge runtime APIs for action handler tests
vi.mock('@forge/kvs', () => ({
  kvs: {
    get: vi.fn(async () => undefined),
    set: vi.fn(async () => undefined)
  }
}));

vi.mock('@forge/api', () => ({
  default: {
    asApp: () => ({
      requestJira: vi.fn(async () => ({ ok: false, json: async () => ({}) }))
    })
  },
  route: (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce((acc, s, i) => acc + s + (values[i] ?? ''), '')
}));

import {
  evaluateGameDayGateAction,
  issueGameDayClearanceAction,
  mcpWebtriggerHandler,
  onJiraIssueEvent,
  simulateBlastRadiusAction
} from '../src/rovoActions';

describe('Remediation Invalidation & Teamwork Graph Policy Edge Cases', () => {
  it('clears prior dual-quorum approval whenever blast radius is re-tuned', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-407');
    expect(exp.dualQuorum).not.toBeNull();
    const retuned = tuneBlastRadius(exp, { canaryTrafficPct: 10, regionalFailoverVerified: true });
    expect(retuned.dualQuorum).toBeNull();
    expect(evaluateGameDayGate(retuned).overallVerdict).toBe('HOLD_FOR_QUORUM');
  });

  it('clears prior dual-quorum approval whenever error budget window is modified', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-407');
    const updated = remediateErrorBudgetWindow(exp, { errorBudgetRemainingPct: 70, burnRate1h: 0.7, burnRate6h: 0.6 });
    expect(updated.dualQuorum).toBeNull();
  });

  it('clears prior dual-quorum approval whenever tripwire config is updated', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-407');
    const updated = attachAutoAbortTripwire(exp, { p99LatencyCeilingMs: 300 });
    expect(updated.dualQuorum).toBeNull();
  });

  it('clears prior dual-quorum approval whenever incident resolution runs', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-407');
    const updated = resolveIncidentCollision(exp);
    expect(updated.dualQuorum).toBeNull();
  });

  it('clears prior dual-quorum approval whenever rollback drill is re-recorded', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-407');
    const updated = verifyRollbackAndSteadyState(exp, { rollbackRecoverySeconds: 10 });
    expect(updated.dualQuorum).toBeNull();
  });

  it('ensures every seeded experiment topology node has valid tg:service and tg:team URNs', () => {
    for (const exp of cloneExperiments()) {
      expect(exp.jiraIssueUrn).toMatch(/^tg:issue:jira:/);
      expect(exp.runbookUrn).toMatch(/^tg:page:confluence:/);
      for (const node of exp.topology) {
        expect(node.serviceUrn).toMatch(/^tg:service:/);
        expect(node.teamUrn).toMatch(/^tg:team:atlassian:/);
      }
    }
  });

  it('approver directory includes both SRE_LEAD and SERVICE_OWNER roles with unique IDs', () => {
    const ids = new Set(APPROVER_DIRECTORY.map((a) => a.accountId));
    expect(ids.size).toBe(APPROVER_DIRECTORY.length);
    expect(APPROVER_DIRECTORY.some((a) => a.role === 'SRE_LEAD')).toBe(true);
    expect(APPROVER_DIRECTORY.some((a) => a.role === 'SERVICE_OWNER')).toBe(true);
  });

  it('clamps simulated canary percentage to [0, 100]', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-412');
    expect(simulateBlastRadius(exp, { canaryTrafficPct: -5 }).simulatedCanaryPct).toBe(0);
    expect(simulateBlastRadius(exp, { canaryTrafficPct: 180 }).simulatedCanaryPct).toBe(100);
  });

  it('recommends 5% canary for Tier-0 targets and 8% for Tier-1 targets', () => {
    const tier0 = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-412');
    const tier1 = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-419');
    expect(simulateBlastRadius(tier0).recommendedCanaryPct).toBe(5);
    expect(simulateBlastRadius(tier1).recommendedCanaryPct).toBe(8);
  });

  it('computes non-negative readiness score scaling monotonically with passing technical gates', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-412');
    const s0 = evaluateGameDayGate(exp).readinessScore;
    const s1 = evaluateGameDayGate(remediateErrorBudgetWindow(exp)).readinessScore;
    const s2 = evaluateGameDayGate(
      tuneBlastRadius(remediateErrorBudgetWindow(exp), { canaryTrafficPct: 5, regionalFailoverVerified: true })
    ).readinessScore;
    expect(s1).toBeGreaterThan(s0);
    expect(s2).toBeGreaterThan(s1);
  });
});

describe('Forge Rovo Actions, Jira Trigger & MCP Webtrigger Handlers', () => {
  it('evaluateGameDayGateAction unwraps Forge event payload and returns verdict', async () => {
    const res = await evaluateGameDayGateAction({ payload: { experimentOrIssueKey: 'CHAOS-419' } });
    expect(res.ok).toBe(true);
    expect(res.data.overallVerdict).toBe('HOLD_FOR_QUORUM');
  });

  it('simulateBlastRadiusAction projects blast radius with canary override', async () => {
    const res = await simulateBlastRadiusAction({
      payload: { experimentOrIssueKey: 'CHAOS-412', canaryTrafficPct: 5 }
    });
    expect(res.ok).toBe(true);
    expect(res.data.simulatedCanaryPct).toBe(5);
    expect(res.data.openBlockingSevCount).toBe(1);
  });

  it('issueGameDayClearanceAction rejects clearance on blocked CHAOS-412', async () => {
    const res = await issueGameDayClearanceAction({
      payload: {
        experimentOrIssueKey: 'CHAOS-412',
        sreLeadId: 'acct-sre-elena',
        sreLeadName: 'Elena Rostova',
        serviceOwnerId: 'acct-owner-kenji',
        serviceOwnerName: 'Kenji Takahashi',
        clearanceRemarks: 'Blocked test'
      }
    });
    expect(res.ok).toBe(false);
  });

  it('onJiraIssueEvent appends a JIRA_TRIGGER_SYNCED audit entry', async () => {
    const out = await onJiraIssueEvent({ payload: { issue: { key: 'CHAOS-412' } } });
    expect(out.ok).toBe(true);
    expect(out.jiraIssueKey).toBe('CHAOS-412');
    expect(out.ledgerLength).toBeGreaterThanOrEqual(2);
  });

  it('mcpWebtriggerHandler returns 405 on GET requests', async () => {
    const resp = await mcpWebtriggerHandler({ method: 'GET' });
    expect(resp.statusCode).toBe(405);
    expect(JSON.parse(resp.body).error.code).toBe(-32600);
  });

  it('mcpWebtriggerHandler returns 200 on valid POST JSON-RPC tools/list', async () => {
    const resp = await mcpWebtriggerHandler({
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    });
    expect(resp.statusCode).toBe(200);
    expect(JSON.parse(resp.body).result.tools).toHaveLength(3);
  });

  it('mcpWebtriggerHandler returns 400 on malformed JSON-RPC body', async () => {
    const resp = await mcpWebtriggerHandler({ method: 'POST', body: '{bad' });
    expect(resp.statusCode).toBe(400);
    expect(JSON.parse(resp.body).error.code).toBe(-32700);
  });
});
