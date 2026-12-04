import { canonicalJson, sha256Hex } from './sha256';
import type {
  FaultInjectionType,
  GameDayExperimentSnapshot,
  GameDayGateEvaluation,
  GameDayLedgerEntry,
  GateCheckResult,
  IssueClearanceResult,
  IssueGameDayClearanceInput,
  LedgerEventType,
  LedgerVerificationResult,
  LinkedIncident,
  TeamworkBlastRadiusSimulation
} from './types';

export const POLICY_LIMITS = {
  MIN_ERROR_BUDGET_REMAINING_PCT: 25.0,
  MAX_BURN_RATE_MULTIPLIER: 2.0,
  MAX_CANARY_TRAFFIC_PCT: 10.0,
  MAX_5XX_CAP_PCT: 1.0,
  MAX_DURATION_MINUTES: 15,
  MAX_ROLLBACK_RECOVERY_SECONDS_EXCLUSIVE: 30,
  GENESIS_PREVIOUS_HASH: '0000000000000000000000000000000000000000000000000000000000000000'
} as const;

const FAULT_LATENCY_IMPACT_MS: Record<FaultInjectionType, number> = {
  AZ_BLACKHOLE: 280,
  LATENCY_INJECTION: 380,
  DB_REPLICA_FAILOVER: 210,
  CACHE_EVICTION_STORM: 145
};

const FAULT_FANOUT_AMPLIFIER: Record<FaultInjectionType, number> = {
  AZ_BLACKHOLE: 1.25,
  LATENCY_INJECTION: 1.0,
  DB_REPLICA_FAILOVER: 1.15,
  CACHE_EVICTION_STORM: 1.1
};

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

export function computeErrorBudgetMinutes30d(sloTargetPct: number): number {
  const totalMinutesIn30Days = 30 * 24 * 60; // 43,200 min
  const errorFraction = Math.max(0, (100 - sloTargetPct) / 100);
  return round2(totalMinutesIn30Days * errorFraction);
}

export function isBlockingIncident(incident: LinkedIncident): boolean {
  return incident.status === 'OPEN' && (incident.severity === 'SEV-1' || incident.severity === 'SEV-2');
}

export function simulateBlastRadius(
  snapshot: GameDayExperimentSnapshot,
  overrides?: {
    canaryTrafficPct?: number;
    faultType?: FaultInjectionType;
  }
): TeamworkBlastRadiusSimulation {
  const effectiveCanary =
    typeof overrides?.canaryTrafficPct === 'number' && !Number.isNaN(overrides.canaryTrafficPct)
      ? Math.max(0, Math.min(100, round1(overrides.canaryTrafficPct)))
      : snapshot.canaryTrafficPct;

  const effectiveFault: FaultInjectionType = overrides?.faultType ?? snapshot.faultType;
  const amplifier = FAULT_FANOUT_AMPLIFIER[effectiveFault];
  const addedLatencyMs = FAULT_LATENCY_IMPACT_MS[effectiveFault];

  let totalProjectedAffectedRps = 0;
  let openBlockingSevCount = 0;
  let hasTier0Node = snapshot.targetServiceTier === 'Tier-0';

  const nodes = snapshot.topology.map((node) => {
    if (node.tier === 'Tier-0' && (node.relation === 'TARGET' || node.relation === 'DOWNSTREAM')) {
      hasTier0Node = true;
    }

    const impactRatio =
      node.relation === 'TARGET'
        ? effectiveCanary / 100
        : node.relation === 'DOWNSTREAM'
          ? (effectiveCanary / 100) * node.trafficShareMultiplier * amplifier
          : (effectiveCanary / 100) * node.trafficShareMultiplier * 0.45;

    const projectedImpactedRps = Math.round(node.baselineRps * Math.min(1, impactRatio));
    if (node.relation === 'TARGET' || node.relation === 'DOWNSTREAM') {
      totalProjectedAffectedRps += projectedImpactedRps;
    }

    const latencyDelta =
      node.relation === 'TARGET'
        ? addedLatencyMs
        : node.relation === 'DOWNSTREAM'
          ? Math.round(addedLatencyMs * node.trafficShareMultiplier)
          : Math.round(addedLatencyMs * 0.35);

    const openBlockingIncidents = node.activeIncidents.filter(isBlockingIncident);
    const advisoryIncidents = node.activeIncidents.filter((inc) => !isBlockingIncident(inc));
    openBlockingSevCount += openBlockingIncidents.length;

    return {
      serviceId: node.serviceId,
      serviceName: node.serviceName,
      serviceUrn: node.serviceUrn,
      tier: node.tier,
      relation: node.relation,
      owningSquad: node.owningSquad,
      teamUrn: node.teamUrn,
      jiraProjectKey: node.jiraProjectKey,
      baselineRps: node.baselineRps,
      projectedImpactedRps,
      projectedP99Ms: node.p99BaselineMs + latencyDelta,
      hasBlockingSev: openBlockingIncidents.length > 0,
      openBlockingIncidents,
      advisoryIncidents
    };
  });

  const tier0ExposedWithoutFailover = hasTier0Node && !snapshot.regionalFailoverVerified;
  const recommendedCanaryPct = hasTier0Node ? 5 : 8;
  const safeUnderPolicy =
    effectiveCanary <= POLICY_LIMITS.MAX_CANARY_TRAFFIC_PCT &&
    !tier0ExposedWithoutFailover &&
    openBlockingSevCount === 0;

  return {
    experimentId: snapshot.experimentId,
    jiraIssueKey: snapshot.jiraIssueKey,
    targetServiceId: snapshot.targetServiceId,
    targetServiceName: snapshot.targetServiceName,
    faultType: effectiveFault,
    simulatedCanaryPct: effectiveCanary,
    regionalFailoverVerified: snapshot.regionalFailoverVerified,
    tier0ExposedWithoutFailover,
    totalProjectedAffectedRps,
    impactedSquadsCount: new Set(nodes.map((n) => n.teamUrn)).size,
    openBlockingSevCount,
    recommendedCanaryPct,
    safeUnderPolicy,
    runbookRef: {
      pageId: snapshot.runbookPageId,
      title: snapshot.runbookTitle,
      urn: snapshot.runbookUrn
    },
    nodes
  };
}

export function evaluateGameDayGate(
  snapshot: GameDayExperimentSnapshot,
  ledgerIntegrityValid = true,
  nowIso = '2026-12-04T07:45:00Z'
): GameDayGateEvaluation {
  const effectiveBurnRate = round2(Math.max(snapshot.errorBudget.burnRate1h, snapshot.errorBudget.burnRate6h));
  const errorBudgetTotalMinutes30d = computeErrorBudgetMinutes30d(snapshot.errorBudget.sloTargetPct);
  const errorBudgetRemainingMinutes = round2(
    errorBudgetTotalMinutes30d * (snapshot.errorBudget.errorBudgetRemainingPct / 100)
  );

  // Gate 1: 30-Day Error-Budget Reserve & Burn-Rate Gate
  const g1Reasons: string[] = [];
  if (snapshot.errorBudget.errorBudgetRemainingPct < POLICY_LIMITS.MIN_ERROR_BUDGET_REMAINING_PCT) {
    g1Reasons.push(
      `30-day error budget remaining is ${snapshot.errorBudget.errorBudgetRemainingPct.toFixed(1)}% (below ${POLICY_LIMITS.MIN_ERROR_BUDGET_REMAINING_PCT.toFixed(0)}% safety reserve)`
    );
  }
  if (effectiveBurnRate > POLICY_LIMITS.MAX_BURN_RATE_MULTIPLIER) {
    g1Reasons.push(
      `Active multi-window burn rate is ${effectiveBurnRate.toFixed(1)}x (1h: ${snapshot.errorBudget.burnRate1h.toFixed(1)}x, 6h: ${snapshot.errorBudget.burnRate6h.toFixed(1)}x; ceiling ${POLICY_LIMITS.MAX_BURN_RATE_MULTIPLIER.toFixed(1)}x)`
    );
  }
  const gate1: GateCheckResult = {
    gateId: 'ERROR_BUDGET_RESERVE_GATE',
    title: '30-Day Error-Budget Reserve',
    status: g1Reasons.length === 0 ? 'PASS' : 'FAIL',
    summary:
      g1Reasons.length === 0
        ? `${snapshot.errorBudget.errorBudgetRemainingPct.toFixed(1)}% reserve (${errorBudgetRemainingMinutes} min left), burn ${effectiveBurnRate.toFixed(1)}x`
        : g1Reasons[0],
    metricValue: `${snapshot.errorBudget.errorBudgetRemainingPct.toFixed(1)}% · ${effectiveBurnRate.toFixed(1)}x`,
    policyLimit: `>= 25.0% · <= 2.0x`,
    blockingReasons: g1Reasons,
    remediationHint:
      g1Reasons.length > 0
        ? 'Shift experiment into healthy SLO cooldown window (>= 25% reserve, burn <= 2.0x).'
        : null
  };

  // Gate 2: Blast-Radius Traffic Cap & Tier-0 Failover Gate
  const blastSim = simulateBlastRadius(snapshot);
  const targetNode = blastSim.nodes.find((n) => n.relation === 'TARGET');
  const estimatedAffectedRps = targetNode?.projectedImpactedRps ?? 0;
  const totalImpactedDownstreamRps = blastSim.nodes
    .filter((n) => n.relation === 'DOWNSTREAM')
    .reduce((acc, n) => acc + n.projectedImpactedRps, 0);

  const g2Reasons: string[] = [];
  if (snapshot.canaryTrafficPct > POLICY_LIMITS.MAX_CANARY_TRAFFIC_PCT) {
    g2Reasons.push(
      `Canary traffic slice ${snapshot.canaryTrafficPct}% exceeds production GameDay cap of <= ${POLICY_LIMITS.MAX_CANARY_TRAFFIC_PCT}%`
    );
  }
  if (blastSim.tier0ExposedWithoutFailover) {
    g2Reasons.push(
      `Tier-0 service path (${snapshot.targetServiceId}) lacks verified multi-AZ regional failover before fault injection`
    );
  }
  const gate2: GateCheckResult = {
    gateId: 'BLAST_RADIUS_TRAFFIC_GATE',
    title: 'Blast-Radius Traffic Cap',
    status: g2Reasons.length === 0 ? 'PASS' : 'FAIL',
    summary:
      g2Reasons.length === 0
        ? `${snapshot.canaryTrafficPct}% canary (${estimatedAffectedRps.toLocaleString('en-US')} target RPS), failover verified`
        : g2Reasons[0],
    metricValue: `${snapshot.canaryTrafficPct}% · ${snapshot.regionalFailoverVerified ? 'AZ Failover OK' : 'No Failover'}`,
    policyLimit: `<= 10% · Tier-0 Failover`,
    blockingReasons: g2Reasons,
    remediationHint:
      g2Reasons.length > 0
        ? `Reduce canary traffic to ${blastSim.recommendedCanaryPct}% and verify multi-AZ regional failover.`
        : null
  };

  // Gate 3: Auto-Abort SLO Tripwire Gate
  const g3Reasons: string[] = [];
  if (!snapshot.tripwire.autoAbortEnabled) {
    g3Reasons.push('Deterministic automatic halt tripwire is disabled');
  }
  if (
    snapshot.tripwire.p99LatencyCeilingMs <= 0 ||
    snapshot.tripwire.p99LatencyCeilingMs > snapshot.tripwire.maxAllowedP99Ms
  ) {
    g3Reasons.push(
      `p99 latency ceiling ${snapshot.tripwire.p99LatencyCeilingMs} ms exceeds tier threshold <= ${snapshot.tripwire.maxAllowedP99Ms} ms`
    );
  }
  if (
    snapshot.tripwire.errorRate5xxCapPct <= 0 ||
    snapshot.tripwire.errorRate5xxCapPct > POLICY_LIMITS.MAX_5XX_CAP_PCT
  ) {
    g3Reasons.push(
      `5xx auto-abort ratio cap ${snapshot.tripwire.errorRate5xxCapPct.toFixed(1)}% exceeds <= ${POLICY_LIMITS.MAX_5XX_CAP_PCT.toFixed(1)}% ceiling`
    );
  }
  if (
    snapshot.tripwire.maxDurationMinutes <= 0 ||
    snapshot.tripwire.maxDurationMinutes > POLICY_LIMITS.MAX_DURATION_MINUTES
  ) {
    g3Reasons.push(
      `Max fault duration ${snapshot.tripwire.maxDurationMinutes} min exceeds <= ${POLICY_LIMITS.MAX_DURATION_MINUTES} min GameDay ceiling`
    );
  }
  const gate3: GateCheckResult = {
    gateId: 'AUTO_ABORT_TRIPWIRE_GATE',
    title: 'Auto-Abort SLO Tripwire',
    status: g3Reasons.length === 0 ? 'PASS' : 'FAIL',
    summary:
      g3Reasons.length === 0
        ? `Auto-abort active: p99 <= ${snapshot.tripwire.p99LatencyCeilingMs} ms, 5xx <= ${snapshot.tripwire.errorRate5xxCapPct.toFixed(1)}%, ${snapshot.tripwire.maxDurationMinutes} min cap`
        : g3Reasons[0],
    metricValue: `${snapshot.tripwire.autoAbortEnabled ? 'Armed' : 'Off'} · ${snapshot.tripwire.errorRate5xxCapPct.toFixed(1)}% · ${snapshot.tripwire.maxDurationMinutes}m`,
    policyLimit: `Armed · <= 1.0% · <= 15m`,
    blockingReasons: g3Reasons,
    remediationHint:
      g3Reasons.length > 0
        ? `Arm auto-abort tripwire (p99 <= ${snapshot.tripwire.maxAllowedP99Ms} ms, 5xx <= 0.5%, duration <= 10 min).`
        : null
  };

  // Gate 4: Active Incident & Change-Collision Gate
  const blockingIncidents: GameDayGateEvaluation['blockingIncidents'] = [];
  for (const node of snapshot.topology) {
    for (const inc of node.activeIncidents) {
      if (isBlockingIncident(inc)) {
        blockingIncidents.push({
          serviceId: node.serviceId,
          serviceName: node.serviceName,
          owningSquad: node.owningSquad,
          incident: inc
        });
      }
    }
  }
  const g4Reasons = blockingIncidents.map(
    (item) =>
      `Active ${item.incident.severity} ${item.incident.issueKey} open on ${item.serviceName} (${item.owningSquad}): ${item.incident.summary}`
  );
  const gate4: GateCheckResult = {
    gateId: 'ACTIVE_INCIDENT_COLLISION_GATE',
    title: 'Active SEV-1/SEV-2 Collision',
    status: g4Reasons.length === 0 ? 'PASS' : 'FAIL',
    summary:
      g4Reasons.length === 0
        ? `0 open SEV-1/SEV-2 collisions across ${snapshot.topology.length} Teamwork Graph services`
        : `${blockingIncidents.length} blocking incident collision (${blockingIncidents[0].incident.severity} ${blockingIncidents[0].incident.issueKey})`,
    metricValue: `${blockingIncidents.length} open SEV-1/2`,
    policyLimit: `0 open SEV-1/2`,
    blockingReasons: g4Reasons,
    remediationHint:
      g4Reasons.length > 0
        ? 'Confirm Jira incident resolution before injecting faults into shared Teamwork Graph path.'
        : null
  };

  // Gate 5: Rollback & Steady-State Hypothesis Gate
  const g5Reasons: string[] = [];
  if (!snapshot.rollback.steadyStateBaselineVerified || !snapshot.rollback.steadyStateHypothesis.trim()) {
    g5Reasons.push('Pre-flight steady-state metric hypothesis has not been verified');
  }
  if (!snapshot.rollback.killSwitchCommand.trim()) {
    g5Reasons.push('Executable kill-switch rollback command is missing');
  }
  if (!snapshot.rollback.killSwitchTested) {
    g5Reasons.push('Kill-switch rollback dry-run drill has not been executed and verified');
  }
  if (
    snapshot.rollback.rollbackRecoverySeconds <= 0 ||
    snapshot.rollback.rollbackRecoverySeconds >= POLICY_LIMITS.MAX_ROLLBACK_RECOVERY_SECONDS_EXCLUSIVE
  ) {
    g5Reasons.push(
      `Measured kill-switch recovery ${snapshot.rollback.rollbackRecoverySeconds}s violates < ${POLICY_LIMITS.MAX_ROLLBACK_RECOVERY_SECONDS_EXCLUSIVE}s ceiling`
    );
  }
  const gate5: GateCheckResult = {
    gateId: 'ROLLBACK_STEADY_STATE_GATE',
    title: 'Rollback & Steady-State Drill',
    status: g5Reasons.length === 0 ? 'PASS' : 'FAIL',
    summary:
      g5Reasons.length === 0
        ? `Baseline verified, kill-switch tested (${snapshot.rollback.rollbackRecoverySeconds}s recovery < 30s)`
        : g5Reasons[0],
    metricValue: `${snapshot.rollback.killSwitchTested ? 'Tested' : 'Untested'} · ${snapshot.rollback.rollbackRecoverySeconds}s`,
    policyLimit: `Tested · < 30s`,
    blockingReasons: g5Reasons,
    remediationHint:
      g5Reasons.length > 0
        ? 'Run kill-switch dry-run drill and confirm steady-state baseline with < 30s drain time.'
        : null
  };

  const technicalGates = [gate1, gate2, gate3, gate4, gate5];
  const passedTechnicalGates = technicalGates.filter((g) => g.status === 'PASS').length;
  const allTechnicalPass = passedTechnicalGates === 5;

  // Gate 6: SRE Lead + Service Owner Dual-Quorum Sign-Off
  const g6Reasons: string[] = [];
  let gate6Status: GateCheckResult['status'] = 'FAIL';

  if (!ledgerIntegrityValid) {
    g6Reasons.push('FIPS 180-4 SHA-256 Audit Ledger hash chain verification failed (fail-closed lock)');
    gate6Status = 'FAIL';
  } else if (!allTechnicalPass) {
    g6Reasons.push(`Interlock locked until all 5 technical gates pass (${passedTechnicalGates}/5 currently passing)`);
    gate6Status = 'FAIL';
  } else if (!snapshot.dualQuorum) {
    g6Reasons.push('Awaiting distinct SRE Lead + Service Owner dual-quorum GameDay sign-off');
    gate6Status = 'PENDING_QUORUM';
  } else {
    const dq = snapshot.dualQuorum;
    if (dq.sreLeadId === dq.serviceOwnerId) {
      g6Reasons.push('Separation of duties violation: SRE Lead and Service Owner must be distinct identities');
    }
    if (dq.sreLeadId === snapshot.authorId || dq.serviceOwnerId === snapshot.authorId) {
      g6Reasons.push(
        `Separation of duties violation: Experiment author (${snapshot.authorName}) cannot self-approve`
      );
    }
    if (!dq.clearanceRemarks || dq.clearanceRemarks.trim().length < 8) {
      g6Reasons.push('GameDay clearance remarks must document maintenance window and pager verification');
    }
    gate6Status = g6Reasons.length === 0 ? 'PASS' : 'FAIL';
  }

  const gate6: GateCheckResult = {
    gateId: 'DUAL_QUORUM_GAMEDAY_GATE',
    title: 'Dual-Quorum GameDay Sign-Off',
    status: gate6Status,
    summary:
      gate6Status === 'PASS' && snapshot.dualQuorum
        ? `Signed by ${snapshot.dualQuorum.sreLeadName} (SRE Lead) + ${snapshot.dualQuorum.serviceOwnerName} (Service Owner)`
        : g6Reasons[0],
    metricValue:
      gate6Status === 'PASS'
        ? '2/2 Signed'
        : gate6Status === 'PENDING_QUORUM'
          ? '0/2 Ready'
          : 'Locked',
    policyLimit: 'SRE Lead + Service Owner',
    blockingReasons: g6Reasons,
    remediationHint:
      gate6Status === 'PENDING_QUORUM'
        ? 'Select distinct SRE Lead and Service Owner (neither the author) to seal GameDay clearance.'
        : null
  };

  let overallVerdict: GameDayGateEvaluation['overallVerdict'];
  let readinessScore: number;

  if (!ledgerIntegrityValid) {
    overallVerdict = 'BLOCKED';
    readinessScore = 0;
  } else if (!allTechnicalPass) {
    overallVerdict = 'BLOCKED';
    readinessScore = Math.round((passedTechnicalGates / 5) * 75);
  } else if (gate6Status === 'PASS') {
    overallVerdict = 'CLEARED_FOR_GAMEDAY';
    readinessScore = 100;
  } else {
    overallVerdict = 'HOLD_FOR_QUORUM';
    readinessScore = 82;
  }

  return {
    experimentId: snapshot.experimentId,
    jiraIssueKey: snapshot.jiraIssueKey,
    overallVerdict,
    readinessScore,
    passedTechnicalGates,
    totalTechnicalGates: 5,
    ledgerIntegrityValid,
    effectiveBurnRate,
    errorBudgetTotalMinutes30d,
    errorBudgetRemainingMinutes,
    estimatedAffectedRps,
    totalImpactedDownstreamRps,
    blockingIncidents,
    gates: [...technicalGates, gate6],
    evaluatedAtIso: nowIso
  };
}

// ============================================================================
// Pure State Remediations (1-Click Controls & Forge Actions)
// ============================================================================

function cloneSnapshot(snapshot: GameDayExperimentSnapshot): GameDayExperimentSnapshot {
  return JSON.parse(JSON.stringify(snapshot)) as GameDayExperimentSnapshot;
}

export function remediateErrorBudgetWindow(
  snapshot: GameDayExperimentSnapshot,
  params?: {
    errorBudgetRemainingPct?: number;
    burnRate1h?: number;
    burnRate6h?: number;
  }
): GameDayExperimentSnapshot {
  const next = cloneSnapshot(snapshot);
  next.errorBudget.errorBudgetRemainingPct = round1(params?.errorBudgetRemainingPct ?? 68.4);
  next.errorBudget.burnRate1h = round1(params?.burnRate1h ?? 0.8);
  next.errorBudget.burnRate6h = round1(params?.burnRate6h ?? 0.7);
  next.dualQuorum = null;
  return next;
}

export function tuneBlastRadius(
  snapshot: GameDayExperimentSnapshot,
  params?: {
    canaryTrafficPct?: number;
    regionalFailoverVerified?: boolean;
  }
): GameDayExperimentSnapshot {
  const next = cloneSnapshot(snapshot);
  const targetCanary =
    typeof params?.canaryTrafficPct === 'number'
      ? Math.max(1, Math.min(100, round1(params.canaryTrafficPct)))
      : 5;
  next.canaryTrafficPct = targetCanary;
  next.regionalFailoverVerified = params?.regionalFailoverVerified ?? true;
  next.faultParameterLabel =
    next.faultType === 'AZ_BLACKHOLE'
      ? `Drop 100% egress in ${next.regionZone} across ${targetCanary}% prod canary (multi-AZ failover verified)`
      : `Scoped fault injection across ${targetCanary}% prod canary`;
  next.dualQuorum = null;
  return next;
}

export function attachAutoAbortTripwire(
  snapshot: GameDayExperimentSnapshot,
  params?: {
    p99LatencyCeilingMs?: number;
    errorRate5xxCapPct?: number;
    maxDurationMinutes?: number;
  }
): GameDayExperimentSnapshot {
  const next = cloneSnapshot(snapshot);
  next.tripwire.autoAbortEnabled = true;
  next.tripwire.p99LatencyCeilingMs = Math.min(
    next.tripwire.maxAllowedP99Ms,
    params?.p99LatencyCeilingMs ?? Math.min(340, next.tripwire.maxAllowedP99Ms)
  );
  next.tripwire.errorRate5xxCapPct = round2(params?.errorRate5xxCapPct ?? 0.5);
  next.tripwire.maxDurationMinutes = params?.maxDurationMinutes ?? 10;
  next.dualQuorum = null;
  return next;
}

export function resolveIncidentCollision(
  snapshot: GameDayExperimentSnapshot,
  incidentIssueKey?: string
): GameDayExperimentSnapshot {
  const next = cloneSnapshot(snapshot);
  for (const node of next.topology) {
    for (const inc of node.activeIncidents) {
      if (incidentIssueKey) {
        if (inc.issueKey.toUpperCase() === incidentIssueKey.trim().toUpperCase()) {
          inc.status = 'RESOLVED';
        }
      } else if (isBlockingIncident(inc)) {
        inc.status = 'RESOLVED';
      }
    }
  }
  next.dualQuorum = null;
  return next;
}

export function verifyRollbackAndSteadyState(
  snapshot: GameDayExperimentSnapshot,
  params?: {
    rollbackRecoverySeconds?: number;
    nowIso?: string;
  }
): GameDayExperimentSnapshot {
  const next = cloneSnapshot(snapshot);
  next.rollback.steadyStateBaselineVerified = true;
  next.rollback.killSwitchTested = true;
  next.rollback.rollbackRecoverySeconds = params?.rollbackRecoverySeconds ?? 12;
  next.rollback.lastDrillIso = params?.nowIso ?? '2026-12-04T07:50:00Z';
  next.dualQuorum = null;
  return next;
}

// ============================================================================
// FIPS 180-4 SHA-256 Tamper-Evident Audit Ledger
// ============================================================================

export function computeLedgerEntryHash(entry: Omit<GameDayLedgerEntry, 'entryHash'>): string {
  const material = canonicalJson({
    sequence: entry.sequence,
    timestampIso: entry.timestampIso,
    experimentId: entry.experimentId,
    jiraIssueKey: entry.jiraIssueKey,
    eventType: entry.eventType,
    actorName: entry.actorName,
    summary: entry.summary,
    payloadDigest: entry.payloadDigest,
    previousHash: entry.previousHash
  });
  return sha256Hex(material);
}

export function appendLedgerEntry(
  ledger: GameDayLedgerEntry[],
  params: {
    experimentId: string;
    jiraIssueKey: string;
    eventType: LedgerEventType;
    actorName: string;
    summary: string;
    payload: Record<string, unknown>;
    timestampIso?: string;
  }
): GameDayLedgerEntry[] {
  const prev = ledger[ledger.length - 1];
  const sequence = prev ? prev.sequence + 1 : 1;
  const previousHash = prev ? prev.entryHash : POLICY_LIMITS.GENESIS_PREVIOUS_HASH;
  const timestampIso = params.timestampIso ?? new Date().toISOString();
  const payloadDigest = sha256Hex(canonicalJson(params.payload));

  const base: Omit<GameDayLedgerEntry, 'entryHash'> = {
    sequence,
    timestampIso,
    experimentId: params.experimentId,
    jiraIssueKey: params.jiraIssueKey,
    eventType: params.eventType,
    actorName: params.actorName,
    summary: params.summary,
    payloadDigest,
    previousHash
  };

  const entryHash = computeLedgerEntryHash(base);
  return [...ledger, { ...base, entryHash }];
}

export function verifyLedgerChain(ledger: GameDayLedgerEntry[]): LedgerVerificationResult {
  if (ledger.length === 0) {
    return {
      valid: false,
      totalEntries: 0,
      brokenAtSequence: 1,
      reason: 'Audit ledger is empty; genesis registration entry missing.',
      headHash: POLICY_LIMITS.GENESIS_PREVIOUS_HASH
    };
  }

  let expectedPrevHash: string = POLICY_LIMITS.GENESIS_PREVIOUS_HASH;

  for (let i = 0; i < ledger.length; i += 1) {
    const entry = ledger[i];
    const expectedSequence = i + 1;

    if (entry.sequence !== expectedSequence) {
      return {
        valid: false,
        totalEntries: ledger.length,
        brokenAtSequence: entry.sequence,
        reason: `Sequence mismatch at index ${i}: expected #${expectedSequence}, found #${entry.sequence}.`,
        headHash: ledger[ledger.length - 1].entryHash
      };
    }

    if (entry.previousHash !== expectedPrevHash) {
      return {
        valid: false,
        totalEntries: ledger.length,
        brokenAtSequence: entry.sequence,
        reason: `Broken hash link at entry #${entry.sequence}: previousHash does not match entry #${entry.sequence - 1}.`,
        headHash: ledger[ledger.length - 1].entryHash
      };
    }

    const recomputed = computeLedgerEntryHash({
      sequence: entry.sequence,
      timestampIso: entry.timestampIso,
      experimentId: entry.experimentId,
      jiraIssueKey: entry.jiraIssueKey,
      eventType: entry.eventType,
      actorName: entry.actorName,
      summary: entry.summary,
      payloadDigest: entry.payloadDigest,
      previousHash: entry.previousHash
    });

    if (recomputed !== entry.entryHash) {
      return {
        valid: false,
        totalEntries: ledger.length,
        brokenAtSequence: entry.sequence,
        reason: `Tampered payload detected at entry #${entry.sequence}: SHA-256 digest mismatch (${entry.entryHash.slice(0, 12)} != ${recomputed.slice(0, 12)}).`,
        headHash: ledger[ledger.length - 1].entryHash
      };
    }

    expectedPrevHash = entry.entryHash;
  }

  return {
    valid: true,
    totalEntries: ledger.length,
    brokenAtSequence: null,
    reason: `All ${ledger.length} FIPS 180-4 SHA-256 ledger entries verified intact.`,
    headHash: ledger[ledger.length - 1].entryHash
  };
}

export function buildSeedLedgers(
  snapshots: GameDayExperimentSnapshot[]
): Record<string, GameDayLedgerEntry[]> {
  const result: Record<string, GameDayLedgerEntry[]> = {};

  for (const snapshot of snapshots) {
    let entries = appendLedgerEntry([], {
      experimentId: snapshot.experimentId,
      jiraIssueKey: snapshot.jiraIssueKey,
      eventType: 'EXPERIMENT_REGISTERED',
      actorName: snapshot.authorName,
      summary: `Registered ${snapshot.faultType} GameDay targeting ${snapshot.targetServiceId} (${snapshot.canaryTrafficPct}% canary in ${snapshot.regionZone}).`,
      payload: {
        experimentId: snapshot.experimentId,
        targetServiceId: snapshot.targetServiceId,
        faultType: snapshot.faultType,
        canaryTrafficPct: snapshot.canaryTrafficPct,
        sloTargetPct: snapshot.errorBudget.sloTargetPct
      },
      timestampIso: '2026-12-04T02:00:00Z'
    });

    if (snapshot.dualQuorum) {
      entries = appendLedgerEntry(entries, {
        experimentId: snapshot.experimentId,
        jiraIssueKey: snapshot.jiraIssueKey,
        eventType: 'GAMEDAY_CLEARANCE_SEALED',
        actorName: `${snapshot.dualQuorum.sreLeadName} + ${snapshot.dualQuorum.serviceOwnerName}`,
        summary: `Dual-quorum GameDay clearance sealed: ${snapshot.dualQuorum.clearanceRemarks}`,
        payload: {
          sreLeadId: snapshot.dualQuorum.sreLeadId,
          serviceOwnerId: snapshot.dualQuorum.serviceOwnerId,
          canaryTrafficPct: snapshot.canaryTrafficPct,
          rollbackRecoverySeconds: snapshot.rollback.rollbackRecoverySeconds
        },
        timestampIso: snapshot.dualQuorum.approvedAtIso
      });
      snapshot.dualQuorum.receiptHash = entries[entries.length - 1].entryHash;
    }

    result[snapshot.experimentId] = entries;
  }

  return result;
}

// ============================================================================
// Dual-Quorum Separation-of-Duties Clearance Sealer
// ============================================================================

export function issueGameDayClearance(
  snapshot: GameDayExperimentSnapshot,
  ledger: GameDayLedgerEntry[],
  input: IssueGameDayClearanceInput,
  nowIso = new Date().toISOString()
): IssueClearanceResult {
  const verification = verifyLedgerChain(ledger);
  const currentEval = evaluateGameDayGate(snapshot, verification.valid, nowIso);

  if (!verification.valid) {
    return {
      ok: false,
      error: `Clearance rejected: ${verification.reason}`,
      snapshot,
      evaluation: currentEval,
      ledger,
      verification
    };
  }

  if (currentEval.passedTechnicalGates < 5) {
    const failedTitles = currentEval.gates
      .slice(0, 5)
      .filter((g) => g.status !== 'PASS')
      .map((g) => g.title)
      .join(', ');
    return {
      ok: false,
      error: `Clearance rejected: technical safety interlock failed (${currentEval.passedTechnicalGates}/5 passing). Resolve: ${failedTitles}.`,
      snapshot,
      evaluation: currentEval,
      ledger,
      verification
    };
  }

  const sreLeadId = input.sreLeadId.trim();
  const sreLeadName = input.sreLeadName.trim();
  const serviceOwnerId = input.serviceOwnerId.trim();
  const serviceOwnerName = input.serviceOwnerName.trim();
  const remarks = input.clearanceRemarks.trim();

  if (!sreLeadId || !sreLeadName || !serviceOwnerId || !serviceOwnerName) {
    return {
      ok: false,
      error: 'Both SRE Lead and Service Owner identities are required for dual-quorum sign-off.',
      snapshot,
      evaluation: currentEval,
      ledger,
      verification
    };
  }

  if (sreLeadId === serviceOwnerId) {
    return {
      ok: false,
      error: 'Separation of duties violation: SRE Lead and Service Owner cannot be the same person.',
      snapshot,
      evaluation: currentEval,
      ledger,
      verification
    };
  }

  if (sreLeadId === snapshot.authorId || serviceOwnerId === snapshot.authorId) {
    return {
      ok: false,
      error: `Separation of duties violation: Experiment author ${snapshot.authorName} (${snapshot.authorId}) is prohibited from self-approving.`,
      snapshot,
      evaluation: currentEval,
      ledger,
      verification
    };
  }

  if (remarks.length < 8) {
    return {
      ok: false,
      error: 'Clearance remarks must be at least 8 characters describing pager readiness and abort verification.',
      snapshot,
      evaluation: currentEval,
      ledger,
      verification
    };
  }

  const nextLedger = appendLedgerEntry(ledger, {
    experimentId: snapshot.experimentId,
    jiraIssueKey: snapshot.jiraIssueKey,
    eventType: 'GAMEDAY_CLEARANCE_SEALED',
    actorName: `${sreLeadName} + ${serviceOwnerName}`,
    summary: `Dual-quorum GameDay clearance sealed: ${remarks}`,
    payload: {
      sreLeadId,
      serviceOwnerId,
      canaryTrafficPct: snapshot.canaryTrafficPct,
      errorBudgetRemainingPct: snapshot.errorBudget.errorBudgetRemainingPct,
      effectiveBurnRate: currentEval.effectiveBurnRate,
      p99LatencyCeilingMs: snapshot.tripwire.p99LatencyCeilingMs,
      errorRate5xxCapPct: snapshot.tripwire.errorRate5xxCapPct,
      rollbackRecoverySeconds: snapshot.rollback.rollbackRecoverySeconds
    },
    timestampIso: nowIso
  });

  const receiptHash = nextLedger[nextLedger.length - 1].entryHash;
  const nextSnapshot = cloneSnapshot(snapshot);
  nextSnapshot.dualQuorum = {
    sreLeadId,
    sreLeadName,
    serviceOwnerId,
    serviceOwnerName,
    clearanceRemarks: remarks,
    approvedAtIso: nowIso,
    receiptHash
  };

  const nextVerification = verifyLedgerChain(nextLedger);
  const nextEval = evaluateGameDayGate(nextSnapshot, nextVerification.valid, nowIso);

  return {
    ok: true,
    snapshot: nextSnapshot,
    evaluation: nextEval,
    ledger: nextLedger,
    verification: nextVerification,
    receiptHash
  };
}

// ============================================================================
// Export Formatters (Markdown & Atlassian Document Format v1)
// ============================================================================

export function exportGameDayBriefMarkdown(
  snapshot: GameDayExperimentSnapshot,
  evaluation: GameDayGateEvaluation,
  blast: TeamworkBlastRadiusSimulation,
  ledger: GameDayLedgerEntry[],
  verification: LedgerVerificationResult
): string {
  const lines = [
    `# ChaosGuard Rovo — SRE GameDay Clearance Brief (${snapshot.jiraIssueKey})`,
    '',
    `- **Experiment:** ${snapshot.experimentId} — ${snapshot.title}`,
    `- **Target Service:** \`${snapshot.targetServiceId}\` (${snapshot.targetServiceTier}, ${snapshot.regionZone})`,
    `- **Fault Mode:** \`${snapshot.faultType}\` (${snapshot.canaryTrafficPct}% canary, ~${blast.totalProjectedAffectedRps.toLocaleString('en-US')} impacted RPS)`,
    `- **Overall Verdict:** \`${evaluation.overallVerdict}\` (Readiness Score: ${evaluation.readinessScore}/100)`,
    `- **30-Day SLO Budget:** ${snapshot.errorBudget.errorBudgetRemainingPct.toFixed(1)}% remaining (${evaluation.errorBudgetRemainingMinutes} / ${evaluation.errorBudgetTotalMinutes30d} min), Burn Rate ${evaluation.effectiveBurnRate.toFixed(1)}x`,
    `- **Runbook:** ${snapshot.runbookPageId} — ${snapshot.runbookTitle} (\`${snapshot.runbookUrn}\`)`,
    '',
    '## 6-Gate SRE Interlock Evaluation',
    '',
    '| Gate | Status | Observed | Policy Limit |',
    '| --- | --- | --- | --- |',
    ...evaluation.gates.map(
      (g) => `| ${g.title} | ${g.status} | ${g.metricValue} | ${g.policyLimit} |`
    ),
    '',
    '## FIPS 180-4 SHA-256 GameDay Audit Ledger',
    '',
    `- **Chain Integrity:** ${verification.valid ? 'VERIFIED' : 'COMPROMISED'} (${verification.totalEntries} entries)`,
    `- **Head Hash:** \`${verification.headHash}\``
  ];

  if (snapshot.dualQuorum) {
    lines.push(
      `- **Dual-Quorum Signers:** ${snapshot.dualQuorum.sreLeadName} (SRE Lead) + ${snapshot.dualQuorum.serviceOwnerName} (Service Owner)`,
      `- **Receipt Hash:** \`${snapshot.dualQuorum.receiptHash}\``
    );
  }

  if (ledger.length > 0) {
    lines.push('', '### Recent Ledger Events');
    for (const item of ledger.slice(-5)) {
      lines.push(`- #${item.sequence} \`${item.eventType}\` by ${item.actorName}: ${item.summary} (\`${item.entryHash.slice(0, 16)}\`)`);
    }
  }

  return lines.join('\n');
}

export function exportGameDayBriefAdf(
  snapshot: GameDayExperimentSnapshot,
  evaluation: GameDayGateEvaluation,
  blast: TeamworkBlastRadiusSimulation,
  verification: LedgerVerificationResult
): Record<string, unknown> {
  return {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'heading',
        attrs: { level: 3 },
        content: [
          {
            type: 'text',
            text: `ChaosGuard Rovo — GameDay Gate Brief (${snapshot.jiraIssueKey}: ${evaluation.overallVerdict})`
          }
        ]
      },
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: `Target: ${snapshot.targetServiceName} (${snapshot.targetServiceTier}, ${snapshot.faultType}, ${snapshot.canaryTrafficPct}% canary, ${blast.totalProjectedAffectedRps} impacted RPS). Readiness Score: ${evaluation.readinessScore}/100. Error budget: ${snapshot.errorBudget.errorBudgetRemainingPct.toFixed(1)}% remaining, ${evaluation.effectiveBurnRate.toFixed(1)}x burn.`
          }
        ]
      },
      {
        type: 'bulletList',
        content: evaluation.gates.map((gate) => ({
          type: 'listItem',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: `[${gate.status}] ${gate.title}: ${gate.summary}`
                }
              ]
            }
          ]
        }))
      },
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: `SHA-256 Ledger Integrity: ${verification.valid ? 'VERIFIED' : 'TAMPERED'} | Head: ${verification.headHash}`
          }
        ]
      }
    ]
  };
}
