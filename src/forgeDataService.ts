import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import {
  appendLedgerEntry,
  attachAutoAbortTripwire,
  buildSeedLedgers,
  evaluateGameDayGate,
  exportGameDayBriefAdf,
  issueGameDayClearance,
  remediateErrorBudgetWindow,
  resolveIncidentCollision,
  simulateBlastRadius,
  tuneBlastRadius,
  verifyLedgerChain,
  verifyRollbackAndSteadyState
} from './engine/chaosGuardEngine';
import { APPROVER_DIRECTORY, cloneExperiments, findExperimentByKeyOrId } from './engine/fixtures';
import type {
  GameDayExperimentSnapshot,
  GameDayLedgerEntry,
  IssueClearanceResult,
  IssueGameDayClearanceInput,
  WorkspaceState
} from './engine/types';

const KVS_EXPERIMENTS_KEY = 'chaosguard:experiments:v1';
const ledgerStorageKey = (experimentId: string): string => `chaosguard:ledger:${experimentId}:v1`;

export async function loadExperimentsAndLedgers(): Promise<{
  snapshots: GameDayExperimentSnapshot[];
  ledgers: Record<string, GameDayLedgerEntry[]>;
}> {
  let snapshots: GameDayExperimentSnapshot[] = cloneExperiments();
  try {
    const stored = await kvs.get<GameDayExperimentSnapshot[]>(KVS_EXPERIMENTS_KEY);
    if (Array.isArray(stored) && stored.length > 0) {
      snapshots = stored;
    } else {
      await kvs.set(KVS_EXPERIMENTS_KEY, snapshots);
    }
  } catch {
    // Graceful fallback outside Forge KVS runtime
  }

  const defaults = buildSeedLedgers(snapshots);
  const ledgers: Record<string, GameDayLedgerEntry[]> = {};

  for (const snapshot of snapshots) {
    try {
      const storedLedger = await kvs.get<GameDayLedgerEntry[]>(ledgerStorageKey(snapshot.experimentId));
      if (Array.isArray(storedLedger) && storedLedger.length > 0) {
        ledgers[snapshot.experimentId] = storedLedger;
      } else {
        ledgers[snapshot.experimentId] = defaults[snapshot.experimentId] ?? [];
        await kvs.set(ledgerStorageKey(snapshot.experimentId), ledgers[snapshot.experimentId]);
      }
    } catch {
      ledgers[snapshot.experimentId] = defaults[snapshot.experimentId] ?? [];
    }
  }

  return { snapshots, ledgers };
}

export async function persistExperimentAndLedger(
  updatedSnapshot: GameDayExperimentSnapshot,
  updatedLedger: GameDayLedgerEntry[],
  allSnapshots: GameDayExperimentSnapshot[]
): Promise<GameDayExperimentSnapshot[]> {
  const nextSnapshots = allSnapshots.map((exp) =>
    exp.experimentId === updatedSnapshot.experimentId ? updatedSnapshot : exp
  );
  try {
    await kvs.set(KVS_EXPERIMENTS_KEY, nextSnapshots);
    await kvs.set(ledgerStorageKey(updatedSnapshot.experimentId), updatedLedger);
  } catch {
    // Graceful fallback outside Forge KVS runtime
  }
  return nextSnapshots;
}

export async function enrichExperimentFromJira(
  snapshot: GameDayExperimentSnapshot,
  issueKey?: string | null
): Promise<GameDayExperimentSnapshot> {
  if (!issueKey) return snapshot;
  try {
    const response = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}`, {
      headers: { Accept: 'application/json' }
    });
    if (!response.ok) return snapshot;
    const issueJson = (await response.json()) as {
      key?: string;
      fields?: { summary?: string };
    };
    if (issueJson.key && issueJson.fields?.summary) {
      return {
        ...snapshot,
        jiraIssueKey: issueJson.key,
        title: issueJson.fields.summary
      };
    }
  } catch {
    // Non-fatal outside live Jira site
  }
  return snapshot;
}

export async function buildForgeWorkspaceState(params: {
  experimentOrIssueKey?: string;
  issueKey?: string | null;
  projectKey?: string | null;
}): Promise<WorkspaceState> {
  const { snapshots, ledgers } = await loadExperimentsAndLedgers();
  const baseSelected = findExperimentByKeyOrId(
    snapshots,
    params.experimentOrIssueKey ?? params.issueKey ?? 'CHAOS-412'
  );
  const selected = await enrichExperimentFromJira(baseSelected, params.issueKey);
  const ledger = ledgers[selected.experimentId] ?? [];
  const verification = verifyLedgerChain(ledger);
  const evaluation = evaluateGameDayGate(selected, verification.valid);
  const blastRadius = simulateBlastRadius(selected);

  return {
    mode: 'FORGE_LIVE',
    activeIssueKey: params.issueKey ?? selected.jiraIssueKey,
    activeProjectKey: params.projectKey ?? 'CHAOS',
    experiments: snapshots,
    selectedExperimentId: selected.experimentId,
    evaluation,
    blastRadius,
    ledger,
    verification,
    approvers: APPROVER_DIRECTORY
  };
}

export async function persistErrorBudgetRemediation(params: {
  experimentOrIssueKey: string;
  errorBudgetRemainingPct?: number;
  burnRate1h?: number;
  burnRate6h?: number;
  actorName?: string;
}): Promise<WorkspaceState> {
  const { snapshots, ledgers } = await loadExperimentsAndLedgers();
  const current = findExperimentByKeyOrId(snapshots, params.experimentOrIssueKey);
  const updated = remediateErrorBudgetWindow(current, {
    errorBudgetRemainingPct: params.errorBudgetRemainingPct,
    burnRate1h: params.burnRate1h,
    burnRate6h: params.burnRate6h
  });
  const nextLedger = appendLedgerEntry(ledgers[current.experimentId] ?? [], {
    experimentId: updated.experimentId,
    jiraIssueKey: updated.jiraIssueKey,
    eventType: 'ERROR_BUDGET_WINDOW_REMEDIATED',
    actorName: params.actorName ?? 'SRE Reliability Console',
    summary: `Rescheduled GameDay onto healthy SLO budget window (${updated.errorBudget.errorBudgetRemainingPct}% reserve, ${updated.errorBudget.burnRate1h}x 1h burn).`,
    payload: {
      errorBudgetRemainingPct: updated.errorBudget.errorBudgetRemainingPct,
      burnRate1h: updated.errorBudget.burnRate1h,
      burnRate6h: updated.errorBudget.burnRate6h
    }
  });
  const nextSnapshots = await persistExperimentAndLedger(updated, nextLedger, snapshots);
  const verification = verifyLedgerChain(nextLedger);

  return {
    mode: 'FORGE_LIVE',
    activeIssueKey: updated.jiraIssueKey,
    activeProjectKey: 'CHAOS',
    experiments: nextSnapshots,
    selectedExperimentId: updated.experimentId,
    evaluation: evaluateGameDayGate(updated, verification.valid),
    blastRadius: simulateBlastRadius(updated),
    ledger: nextLedger,
    verification,
    approvers: APPROVER_DIRECTORY
  };
}

export async function persistBlastRadiusTuning(params: {
  experimentOrIssueKey: string;
  canaryTrafficPct?: number;
  regionalFailoverVerified?: boolean;
  actorName?: string;
}): Promise<WorkspaceState> {
  const { snapshots, ledgers } = await loadExperimentsAndLedgers();
  const current = findExperimentByKeyOrId(snapshots, params.experimentOrIssueKey);
  const updated = tuneBlastRadius(current, {
    canaryTrafficPct: params.canaryTrafficPct,
    regionalFailoverVerified: params.regionalFailoverVerified
  });
  const nextLedger = appendLedgerEntry(ledgers[current.experimentId] ?? [], {
    experimentId: updated.experimentId,
    jiraIssueKey: updated.jiraIssueKey,
    eventType: 'BLAST_RADIUS_TUNED',
    actorName: params.actorName ?? 'SRE Reliability Console',
    summary: `Tuned fault blast radius to ${updated.canaryTrafficPct}% canary with multi-AZ failover ${updated.regionalFailoverVerified ? 'verified' : 'unverified'}.`,
    payload: {
      canaryTrafficPct: updated.canaryTrafficPct,
      regionalFailoverVerified: updated.regionalFailoverVerified
    }
  });
  const nextSnapshots = await persistExperimentAndLedger(updated, nextLedger, snapshots);
  const verification = verifyLedgerChain(nextLedger);

  return {
    mode: 'FORGE_LIVE',
    activeIssueKey: updated.jiraIssueKey,
    activeProjectKey: 'CHAOS',
    experiments: nextSnapshots,
    selectedExperimentId: updated.experimentId,
    evaluation: evaluateGameDayGate(updated, verification.valid),
    blastRadius: simulateBlastRadius(updated),
    ledger: nextLedger,
    verification,
    approvers: APPROVER_DIRECTORY
  };
}

export async function persistTripwireAttachment(params: {
  experimentOrIssueKey: string;
  p99LatencyCeilingMs?: number;
  errorRate5xxCapPct?: number;
  maxDurationMinutes?: number;
  actorName?: string;
}): Promise<WorkspaceState> {
  const { snapshots, ledgers } = await loadExperimentsAndLedgers();
  const current = findExperimentByKeyOrId(snapshots, params.experimentOrIssueKey);
  const updated = attachAutoAbortTripwire(current, {
    p99LatencyCeilingMs: params.p99LatencyCeilingMs,
    errorRate5xxCapPct: params.errorRate5xxCapPct,
    maxDurationMinutes: params.maxDurationMinutes
  });
  const nextLedger = appendLedgerEntry(ledgers[current.experimentId] ?? [], {
    experimentId: updated.experimentId,
    jiraIssueKey: updated.jiraIssueKey,
    eventType: 'TRIPWIRE_ATTACHED',
    actorName: params.actorName ?? 'SRE Reliability Console',
    summary: `Armed automatic SLO abort tripwire (p99 <= ${updated.tripwire.p99LatencyCeilingMs} ms, 5xx <= ${updated.tripwire.errorRate5xxCapPct}%, max ${updated.tripwire.maxDurationMinutes}m).`,
    payload: {
      p99LatencyCeilingMs: updated.tripwire.p99LatencyCeilingMs,
      errorRate5xxCapPct: updated.tripwire.errorRate5xxCapPct,
      maxDurationMinutes: updated.tripwire.maxDurationMinutes
    }
  });
  const nextSnapshots = await persistExperimentAndLedger(updated, nextLedger, snapshots);
  const verification = verifyLedgerChain(nextLedger);

  return {
    mode: 'FORGE_LIVE',
    activeIssueKey: updated.jiraIssueKey,
    activeProjectKey: 'CHAOS',
    experiments: nextSnapshots,
    selectedExperimentId: updated.experimentId,
    evaluation: evaluateGameDayGate(updated, verification.valid),
    blastRadius: simulateBlastRadius(updated),
    ledger: nextLedger,
    verification,
    approvers: APPROVER_DIRECTORY
  };
}

export async function persistIncidentCollisionResolution(params: {
  experimentOrIssueKey: string;
  incidentIssueKey?: string;
  actorName?: string;
}): Promise<WorkspaceState> {
  const { snapshots, ledgers } = await loadExperimentsAndLedgers();
  const current = findExperimentByKeyOrId(snapshots, params.experimentOrIssueKey);
  const updated = resolveIncidentCollision(current, params.incidentIssueKey);
  const nextLedger = appendLedgerEntry(ledgers[current.experimentId] ?? [], {
    experimentId: updated.experimentId,
    jiraIssueKey: updated.jiraIssueKey,
    eventType: 'INCIDENT_COLLISION_CLEARED',
    actorName: params.actorName ?? 'Incident Commander',
    summary: `Verified Jira incident clearance (${params.incidentIssueKey ?? 'all blocking SEV-1/SEV-2'}) across Teamwork Graph dependency path.`,
    payload: {
      incidentIssueKey: params.incidentIssueKey ?? 'ALL_BLOCKING'
    }
  });
  const nextSnapshots = await persistExperimentAndLedger(updated, nextLedger, snapshots);
  const verification = verifyLedgerChain(nextLedger);

  return {
    mode: 'FORGE_LIVE',
    activeIssueKey: updated.jiraIssueKey,
    activeProjectKey: 'CHAOS',
    experiments: nextSnapshots,
    selectedExperimentId: updated.experimentId,
    evaluation: evaluateGameDayGate(updated, verification.valid),
    blastRadius: simulateBlastRadius(updated),
    ledger: nextLedger,
    verification,
    approvers: APPROVER_DIRECTORY
  };
}

export async function persistRollbackVerification(params: {
  experimentOrIssueKey: string;
  rollbackRecoverySeconds?: number;
  actorName?: string;
}): Promise<WorkspaceState> {
  const { snapshots, ledgers } = await loadExperimentsAndLedgers();
  const current = findExperimentByKeyOrId(snapshots, params.experimentOrIssueKey);
  const updated = verifyRollbackAndSteadyState(current, {
    rollbackRecoverySeconds: params.rollbackRecoverySeconds
  });
  const nextLedger = appendLedgerEntry(ledgers[current.experimentId] ?? [], {
    experimentId: updated.experimentId,
    jiraIssueKey: updated.jiraIssueKey,
    eventType: 'ROLLBACK_DRILL_VERIFIED',
    actorName: params.actorName ?? 'SRE Reliability Console',
    summary: `Verified steady-state baseline and dry-run kill-switch drill (${updated.rollback.rollbackRecoverySeconds}s recovery < 30s).`,
    payload: {
      killSwitchCommand: updated.rollback.killSwitchCommand,
      rollbackRecoverySeconds: updated.rollback.rollbackRecoverySeconds
    }
  });
  const nextSnapshots = await persistExperimentAndLedger(updated, nextLedger, snapshots);
  const verification = verifyLedgerChain(nextLedger);

  return {
    mode: 'FORGE_LIVE',
    activeIssueKey: updated.jiraIssueKey,
    activeProjectKey: 'CHAOS',
    experiments: nextSnapshots,
    selectedExperimentId: updated.experimentId,
    evaluation: evaluateGameDayGate(updated, verification.valid),
    blastRadius: simulateBlastRadius(updated),
    ledger: nextLedger,
    verification,
    approvers: APPROVER_DIRECTORY
  };
}

export async function persistGameDayClearance(
  input: IssueGameDayClearanceInput
): Promise<IssueClearanceResult> {
  const { snapshots, ledgers } = await loadExperimentsAndLedgers();
  const current = findExperimentByKeyOrId(snapshots, input.experimentOrIssueKey);
  const currentLedger = ledgers[current.experimentId] ?? [];

  const result = issueGameDayClearance(current, currentLedger, input);
  if (!result.ok) {
    return result;
  }

  await persistExperimentAndLedger(result.snapshot, result.ledger, snapshots);

  let jiraCommentPosted = false;
  if (input.postJiraComment) {
    try {
      const blast = simulateBlastRadius(result.snapshot);
      const adfBody = exportGameDayBriefAdf(
        result.snapshot,
        result.evaluation,
        blast,
        result.verification
      );
      const resp = await api
        .asApp()
        .requestJira(route`/rest/api/3/issue/${result.snapshot.jiraIssueKey}/comment`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ body: adfBody })
        });
      jiraCommentPosted = resp.ok;
    } catch {
      jiraCommentPosted = false;
    }
  }

  return {
    ...result,
    jiraCommentPosted
  };
}

export async function recordJiraTriggerAudit(issueKey: string): Promise<{
  ok: boolean;
  jiraIssueKey: string;
  overallVerdict: string;
  ledgerLength: number;
}> {
  const { snapshots, ledgers } = await loadExperimentsAndLedgers();
  const current = findExperimentByKeyOrId(snapshots, issueKey);
  const ledger = ledgers[current.experimentId] ?? [];
  const evalBefore = evaluateGameDayGate(current, verifyLedgerChain(ledger).valid);

  const nextLedger = appendLedgerEntry(ledger, {
    experimentId: current.experimentId,
    jiraIssueKey: current.jiraIssueKey,
    eventType: 'JIRA_TRIGGER_SYNCED',
    actorName: 'ChaosGuard Forge Trigger',
    summary: `Re-evaluated Jira issue ${issueKey} on lifecycle update -> ${evalBefore.overallVerdict} (${evalBefore.readinessScore}/100).`,
    payload: {
      triggerIssueKey: issueKey,
      overallVerdict: evalBefore.overallVerdict,
      readinessScore: evalBefore.readinessScore
    }
  });

  await persistExperimentAndLedger(current, nextLedger, snapshots);

  return {
    ok: true,
    jiraIssueKey: current.jiraIssueKey,
    overallVerdict: evalBefore.overallVerdict,
    ledgerLength: nextLedger.length
  };
}
