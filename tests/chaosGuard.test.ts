import { describe, expect, it } from 'vitest';
import {
  attachAutoAbortTripwire,
  buildSeedLedgers,
  computeErrorBudgetMinutes30d,
  evaluateGameDayGate,
  exportGameDayBriefAdf,
  exportGameDayBriefMarkdown,
  isBlockingIncident,
  issueGameDayClearance,
  remediateErrorBudgetWindow,
  resolveIncidentCollision,
  simulateBlastRadius,
  tuneBlastRadius,
  verifyLedgerChain,
  verifyRollbackAndSteadyState
} from '../src/engine/chaosGuardEngine';
import { cloneExperiments, findExperimentByKeyOrId } from '../src/engine/fixtures';
import { canonicalJson, sha256Hex } from '../src/engine/sha256';

describe('FIPS 180-4 SHA-256 & Canonical JSON', () => {
  it('matches NIST vector for empty string', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  it('matches NIST vector for "abc"', () => {
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });

  it('matches NIST vector for 448-bit multi-block message', () => {
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'
    );
  });

  it('produces identical canonical JSON regardless of key order', () => {
    const a = canonicalJson({ z: 1, a: { c: 3, b: 2 }, arr: [2, 1] });
    const b = canonicalJson({ a: { b: 2, c: 3 }, arr: [2, 1], z: 1 });
    expect(a).toBe(b);
  });

  it('omits undefined keys deterministically in canonicalJson', () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
  });
});

describe('Seeded Scenarios & Fixtures', () => {
  it('contains 4 distinct SRE GameDay experiments', () => {
    const list = cloneExperiments();
    expect(list).toHaveLength(4);
    expect(new Set(list.map((e) => e.jiraIssueKey)).size).toBe(4);
  });

  it('finds experiments by Jira key, Experiment ID, or target service ID case-insensitively', () => {
    const list = cloneExperiments();
    expect(findExperimentByKeyOrId(list, 'chaos-419').experimentId).toBe('EXP-LAT-419');
    expect(findExperimentByKeyOrId(list, 'exp-dbr-425').jiraIssueKey).toBe('CHAOS-425');
    expect(findExperimentByKeyOrId(list, 'session-redis-cluster').jiraIssueKey).toBe('CHAOS-407');
  });

  it('falls back to CHAOS-412 when lookup key is empty or unknown', () => {
    const list = cloneExperiments();
    expect(findExperimentByKeyOrId(list, '').jiraIssueKey).toBe('CHAOS-412');
    expect(findExperimentByKeyOrId(list, 'UNKNOWN-999').jiraIssueKey).toBe('CHAOS-412');
  });

  it('evaluates CHAOS-412 as BLOCKED with 0/5 technical gates passing initially', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-412');
    const evalRes = evaluateGameDayGate(exp, true);
    expect(evalRes.overallVerdict).toBe('BLOCKED');
    expect(evalRes.passedTechnicalGates).toBe(0);
    expect(evalRes.readinessScore).toBe(0);
  });

  it('evaluates CHAOS-419 as HOLD_FOR_QUORUM with 5/5 technical gates passing', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-419');
    const evalRes = evaluateGameDayGate(exp, true);
    expect(evalRes.overallVerdict).toBe('HOLD_FOR_QUORUM');
    expect(evalRes.passedTechnicalGates).toBe(5);
    expect(evalRes.readinessScore).toBe(82);
  });

  it('evaluates CHAOS-425 as BLOCKED on SEV-2 collision and untested 42s kill-switch', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-425');
    const evalRes = evaluateGameDayGate(exp, true);
    expect(evalRes.overallVerdict).toBe('BLOCKED');
    expect(evalRes.passedTechnicalGates).toBe(3);
    expect(evalRes.blockingIncidents).toHaveLength(1);
    expect(evalRes.blockingIncidents[0].incident.issueKey).toBe('INC-8854');
  });

  it('evaluates CHAOS-407 as CLEARED_FOR_GAMEDAY with 100/100 score and sealed receipt', () => {
    const list = cloneExperiments();
    const ledgers = buildSeedLedgers(list);
    const exp = findExperimentByKeyOrId(list, 'CHAOS-407');
    const ver = verifyLedgerChain(ledgers[exp.experimentId]);
    const evalRes = evaluateGameDayGate(exp, ver.valid);
    expect(ver.valid).toBe(true);
    expect(evalRes.overallVerdict).toBe('CLEARED_FOR_GAMEDAY');
    expect(evalRes.readinessScore).toBe(100);
    expect(exp.dualQuorum?.receiptHash).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe('Gate 1: 30-Day Error-Budget Reserve & Burn Rate', () => {
  it('computes 30-day error budget minutes accurately for 99.95% and 99.9% SLOs', () => {
    expect(computeErrorBudgetMinutes30d(99.95)).toBe(21.6);
    expect(computeErrorBudgetMinutes30d(99.9)).toBe(43.2);
  });

  it('blocks when error budget remaining is 24.9% (< 25%)', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-419');
    exp.errorBudget.errorBudgetRemainingPct = 24.9;
    const g1 = evaluateGameDayGate(exp).gates[0];
    expect(g1.status).toBe('FAIL');
  });

  it('passes at exact 25.0% error budget and 2.0x burn rate boundary', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-419');
    exp.errorBudget.errorBudgetRemainingPct = 25.0;
    exp.errorBudget.burnRate1h = 2.0;
    exp.errorBudget.burnRate6h = 1.9;
    const g1 = evaluateGameDayGate(exp).gates[0];
    expect(g1.status).toBe('PASS');
  });

  it('blocks when 1h burn rate exceeds 2.0x even if 6h burn rate is low', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-419');
    exp.errorBudget.burnRate1h = 2.1;
    exp.errorBudget.burnRate6h = 0.7;
    const evalRes = evaluateGameDayGate(exp);
    expect(evalRes.effectiveBurnRate).toBe(2.1);
    expect(evalRes.gates[0].status).toBe('FAIL');
  });

  it('blocks when 6h burn rate exceeds 2.0x even if 1h burn rate recovered', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-419');
    exp.errorBudget.burnRate1h = 1.2;
    exp.errorBudget.burnRate6h = 2.4;
    const evalRes = evaluateGameDayGate(exp);
    expect(evalRes.effectiveBurnRate).toBe(2.4);
    expect(evalRes.gates[0].status).toBe('FAIL');
  });

  it('remediates error budget window cleanly into passing state', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-412');
    const fixed = remediateErrorBudgetWindow(exp);
    expect(evaluateGameDayGate(fixed).gates[0].status).toBe('PASS');
  });
});

describe('Gate 2: Blast-Radius Traffic Cap & Tier-0 Failover', () => {
  it('blocks canary traffic at 10.1% (> 10% cap)', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-419');
    exp.canaryTrafficPct = 10.1;
    expect(evaluateGameDayGate(exp).gates[1].status).toBe('FAIL');
  });

  it('passes canary traffic at exact 10% cap when failover verified', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-419');
    exp.canaryTrafficPct = 10;
    expect(evaluateGameDayGate(exp).gates[1].status).toBe('PASS');
  });

  it('blocks Tier-0 experiment at 5% canary if regional failover is not verified', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-412');
    exp.canaryTrafficPct = 5;
    exp.regionalFailoverVerified = false;
    const g2 = evaluateGameDayGate(exp).gates[1];
    expect(g2.status).toBe('FAIL');
    expect(g2.blockingReasons[0]).toContain('Tier-0');
  });

  it('allows Tier-1 experiment without Tier-0 downstream nodes even if regionalFailoverVerified is false', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-419');
    exp.regionalFailoverVerified = false;
    expect(evaluateGameDayGate(exp).gates[1].status).toBe('PASS');
  });

  it('blocks when a downstream node is Tier-0 without regional failover even if target is Tier-1', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-419');
    exp.regionalFailoverVerified = false;
    exp.topology[2].tier = 'Tier-0';
    expect(evaluateGameDayGate(exp).gates[1].status).toBe('FAIL');
  });

  it('reduces projected affected RPS proportionally when canary shrinks from 35% to 5%', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-412');
    const high = simulateBlastRadius(exp, { canaryTrafficPct: 35 });
    const low = simulateBlastRadius(exp, { canaryTrafficPct: 5 });
    expect(low.totalProjectedAffectedRps).toBeLessThan(high.totalProjectedAffectedRps / 5);
  });

  it('simulates all 4 fault types with distinct latency and fan-out projections', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-419');
    const az = simulateBlastRadius(exp, { faultType: 'AZ_BLACKHOLE' });
    const lat = simulateBlastRadius(exp, { faultType: 'LATENCY_INJECTION' });
    const db = simulateBlastRadius(exp, { faultType: 'DB_REPLICA_FAILOVER' });
    const cache = simulateBlastRadius(exp, { faultType: 'CACHE_EVICTION_STORM' });
    expect(az.totalProjectedAffectedRps).toBeGreaterThan(lat.totalProjectedAffectedRps);
    expect(db.totalProjectedAffectedRps).toBeGreaterThan(cache.totalProjectedAffectedRps);
  });
});

describe('Gate 3: Auto-Abort SLO Tripwire', () => {
  it('blocks when autoAbortEnabled is false even with valid thresholds', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-419');
    exp.tripwire.autoAbortEnabled = false;
    expect(evaluateGameDayGate(exp).gates[2].status).toBe('FAIL');
  });

  it('blocks when 5xx cap exceeds 1.0%', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-419');
    exp.tripwire.errorRate5xxCapPct = 1.1;
    expect(evaluateGameDayGate(exp).gates[2].status).toBe('FAIL');
  });

  it('passes at exact 1.0% 5xx cap and 15 min max duration', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-419');
    exp.tripwire.errorRate5xxCapPct = 1.0;
    exp.tripwire.maxDurationMinutes = 15;
    expect(evaluateGameDayGate(exp).gates[2].status).toBe('PASS');
  });

  it('blocks when duration exceeds 15 minutes', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-419');
    exp.tripwire.maxDurationMinutes = 16;
    expect(evaluateGameDayGate(exp).gates[2].status).toBe('FAIL');
  });

  it('blocks when p99 latency ceiling exceeds tier limit', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-419');
    exp.tripwire.p99LatencyCeilingMs = exp.tripwire.maxAllowedP99Ms + 10;
    expect(evaluateGameDayGate(exp).gates[2].status).toBe('FAIL');
  });

  it('attaches valid auto-abort tripwire via 1-click helper', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-412');
    const fixed = attachAutoAbortTripwire(exp);
    expect(evaluateGameDayGate(fixed).gates[2].status).toBe('PASS');
  });
});

describe('Gate 4: Active Incident & Change-Collision', () => {
  it('treats OPEN SEV-1 and OPEN SEV-2 as blocking, but OPEN SEV-3 as advisory', () => {
    expect(
      isBlockingIncident({
        issueKey: 'INC-1',
        incidentUrn: 'tg:issue:jira:INC-1',
        severity: 'SEV-1',
        status: 'OPEN',
        summary: 'Outage',
        openedAtIso: '2026-12-04T00:00:00Z',
        commanderName: 'A'
      })
    ).toBe(true);

    expect(
      isBlockingIncident({
        issueKey: 'INC-2',
        incidentUrn: 'tg:issue:jira:INC-2',
        severity: 'SEV-2',
        status: 'OPEN',
        summary: 'Lag',
        openedAtIso: '2026-12-04T00:00:00Z',
        commanderName: 'B'
      })
    ).toBe(true);

    expect(
      isBlockingIncident({
        issueKey: 'INC-3',
        incidentUrn: 'tg:issue:jira:INC-3',
        severity: 'SEV-3',
        status: 'OPEN',
        summary: 'Minor',
        openedAtIso: '2026-12-04T00:00:00Z',
        commanderName: 'C'
      })
    ).toBe(false);
  });

  it('passes Gate 4 after resolving INC-8841 while keeping SEV-3 INC-8799 open as advisory', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-412');
    const resolved = resolveIncidentCollision(exp, 'INC-8841');
    const evalRes = evaluateGameDayGate(resolved);
    expect(evalRes.gates[3].status).toBe('PASS');
    expect(evalRes.blockingIncidents).toHaveLength(0);
    const relayNode = resolved.topology.find((n) => n.serviceId === 'merchant-webhook-relay');
    expect(relayNode?.activeIncidents[0].status).toBe('OPEN');
  });

  it('blocks if an UPSTREAM Teamwork Graph node has an OPEN SEV-1 incident', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-419');
    exp.topology[0].activeIncidents.push({
      issueKey: 'INC-9001',
      incidentUrn: 'tg:issue:jira:INC-9001',
      severity: 'SEV-1',
      status: 'OPEN',
      summary: 'Edge TLS cert expiry',
      openedAtIso: '2026-12-04T07:00:00Z',
      commanderName: 'OnCall'
    });
    expect(evaluateGameDayGate(exp).gates[3].status).toBe('FAIL');
  });
});

describe('Gate 5: Rollback & Steady-State Hypothesis', () => {
  it('blocks at exact 30s kill-switch recovery (strictly < 30s required)', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-419');
    exp.rollback.rollbackRecoverySeconds = 30;
    expect(evaluateGameDayGate(exp).gates[4].status).toBe('FAIL');
  });

  it('passes at 29s kill-switch recovery when tested and steady-state verified', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-419');
    exp.rollback.rollbackRecoverySeconds = 29;
    expect(evaluateGameDayGate(exp).gates[4].status).toBe('PASS');
  });

  it('blocks when steady-state baseline is unverified', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-419');
    exp.rollback.steadyStateBaselineVerified = false;
    expect(evaluateGameDayGate(exp).gates[4].status).toBe('FAIL');
  });

  it('blocks when kill-switch command is empty', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-419');
    exp.rollback.killSwitchCommand = '   ';
    expect(evaluateGameDayGate(exp).gates[4].status).toBe('FAIL');
  });

  it('verifies kill-switch drill cleanly under 30s', () => {
    const exp = findExperimentByKeyOrId(cloneExperiments(), 'CHAOS-412');
    const fixed = verifyRollbackAndSteadyState(exp, { rollbackRecoverySeconds: 12 });
    expect(evaluateGameDayGate(fixed).gates[4].status).toBe('PASS');
  });
});

describe('End-to-End Remediation + Gate 6 Dual-Quorum Separation of Duties', () => {
  it('transitions CHAOS-412 from BLOCKED -> HOLD_FOR_QUORUM -> CLEARED_FOR_GAMEDAY', () => {
    const list = cloneExperiments();
    const ledgers = buildSeedLedgers(list);
    let exp = findExperimentByKeyOrId(list, 'CHAOS-412');
    const ledger = ledgers[exp.experimentId];

    expect(evaluateGameDayGate(exp).overallVerdict).toBe('BLOCKED');

    exp = remediateErrorBudgetWindow(exp);
    exp = tuneBlastRadius(exp, { canaryTrafficPct: 5, regionalFailoverVerified: true });
    exp = attachAutoAbortTripwire(exp);
    exp = resolveIncidentCollision(exp, 'INC-8841');
    exp = verifyRollbackAndSteadyState(exp, { rollbackRecoverySeconds: 12 });

    const preQuorum = evaluateGameDayGate(exp);
    expect(preQuorum.overallVerdict).toBe('HOLD_FOR_QUORUM');
    expect(preQuorum.passedTechnicalGates).toBe(5);
    expect(preQuorum.readinessScore).toBe(82);

    const clearance = issueGameDayClearance(exp, ledger, {
      experimentOrIssueKey: exp.jiraIssueKey,
      sreLeadId: 'acct-sre-elena',
      sreLeadName: 'Elena Rostova',
      serviceOwnerId: 'acct-owner-kenji',
      serviceOwnerName: 'Kenji Takahashi',
      clearanceRemarks: 'Verified 5% canary cap, multi-AZ failover, and 12s kill-switch drill.'
    });

    expect(clearance.ok).toBe(true);
    expect(clearance.evaluation.overallVerdict).toBe('CLEARED_FOR_GAMEDAY');
    expect(clearance.evaluation.readinessScore).toBe(100);
    expect(clearance.receiptHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('rejects clearance when technical gates are not all passing', () => {
    const list = cloneExperiments();
    const ledgers = buildSeedLedgers(list);
    const exp = findExperimentByKeyOrId(list, 'CHAOS-412');
    const res = issueGameDayClearance(exp, ledgers[exp.experimentId], {
      experimentOrIssueKey: 'CHAOS-412',
      sreLeadId: 'acct-sre-elena',
      sreLeadName: 'Elena Rostova',
      serviceOwnerId: 'acct-owner-kenji',
      serviceOwnerName: 'Kenji Takahashi',
      clearanceRemarks: 'Attempt bypass while blocked'
    });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('technical safety interlock failed');
  });

  it('rejects clearance when SRE Lead and Service Owner are the same person', () => {
    const list = cloneExperiments();
    const ledgers = buildSeedLedgers(list);
    const exp = findExperimentByKeyOrId(list, 'CHAOS-419');
    const res = issueGameDayClearance(exp, ledgers[exp.experimentId], {
      experimentOrIssueKey: 'CHAOS-419',
      sreLeadId: 'acct-sre-elena',
      sreLeadName: 'Elena Rostova',
      serviceOwnerId: 'acct-sre-elena',
      serviceOwnerName: 'Elena Rostova',
      clearanceRemarks: 'Duplicate identity sign-off test'
    });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('cannot be the same person');
  });

  it('rejects experiment author self-approval as SRE Lead', () => {
    const list = cloneExperiments();
    const ledgers = buildSeedLedgers(list);
    const exp = findExperimentByKeyOrId(list, 'CHAOS-419');
    const res = issueGameDayClearance(exp, ledgers[exp.experimentId], {
      experimentOrIssueKey: 'CHAOS-419',
      sreLeadId: exp.authorId,
      sreLeadName: exp.authorName,
      serviceOwnerId: 'acct-owner-kenji',
      serviceOwnerName: 'Kenji Takahashi',
      clearanceRemarks: 'Author attempting self-approval as SRE Lead'
    });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('prohibited from self-approving');
  });

  it('rejects experiment author self-approval as Service Owner', () => {
    const list = cloneExperiments();
    const ledgers = buildSeedLedgers(list);
    const exp = findExperimentByKeyOrId(list, 'CHAOS-419');
    const res = issueGameDayClearance(exp, ledgers[exp.experimentId], {
      experimentOrIssueKey: 'CHAOS-419',
      sreLeadId: 'acct-sre-elena',
      sreLeadName: 'Elena Rostova',
      serviceOwnerId: exp.authorId,
      serviceOwnerName: exp.authorName,
      clearanceRemarks: 'Author attempting self-approval as Service Owner'
    });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('prohibited from self-approving');
  });

  it('rejects clearance when remarks are shorter than 8 characters', () => {
    const list = cloneExperiments();
    const ledgers = buildSeedLedgers(list);
    const exp = findExperimentByKeyOrId(list, 'CHAOS-419');
    const res = issueGameDayClearance(exp, ledgers[exp.experimentId], {
      experimentOrIssueKey: 'CHAOS-419',
      sreLeadId: 'acct-sre-elena',
      sreLeadName: 'Elena Rostova',
      serviceOwnerId: 'acct-owner-kenji',
      serviceOwnerName: 'Kenji Takahashi',
      clearanceRemarks: 'ok'
    });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('at least 8 characters');
  });

  it('exports valid Markdown brief and Jira ADF v1 document', () => {
    const list = cloneExperiments();
    const ledgers = buildSeedLedgers(list);
    const exp = findExperimentByKeyOrId(list, 'CHAOS-407');
    const ledger = ledgers[exp.experimentId];
    const ver = verifyLedgerChain(ledger);
    const ev = evaluateGameDayGate(exp, ver.valid);
    const blast = simulateBlastRadius(exp);

    const md = exportGameDayBriefMarkdown(exp, ev, blast, ledger, ver);
    expect(md).toContain('CHAOS-407');
    expect(md).toContain('CLEARED_FOR_GAMEDAY');
    expect(md).toContain('FIPS 180-4 SHA-256');

    const adf = exportGameDayBriefAdf(exp, ev, blast, ver);
    expect(adf.type).toBe('doc');
    expect(adf.version).toBe(1);
    expect(Array.isArray(adf.content)).toBe(true);
  });
});
