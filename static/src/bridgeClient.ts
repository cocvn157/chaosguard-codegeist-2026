import {
  appendLedgerEntry,
  attachAutoAbortTripwire,
  buildSeedLedgers,
  evaluateGameDayGate,
  exportGameDayBriefAdf,
  exportGameDayBriefMarkdown,
  issueGameDayClearance,
  remediateErrorBudgetWindow,
  resolveIncidentCollision,
  simulateBlastRadius,
  tuneBlastRadius,
  verifyLedgerChain,
  verifyRollbackAndSteadyState
} from '@engine/chaosGuardEngine';
import { APPROVER_DIRECTORY, cloneExperiments, findExperimentByKeyOrId } from '@engine/fixtures';
import type {
  GameDayExperimentSnapshot,
  GameDayLedgerEntry,
  IssueClearanceResult,
  IssueGameDayClearanceInput,
  WorkspaceState
} from '@engine/types';
import { handleMcpJsonRpcRequest, type JsonRpcResponse } from '@mcp';

interface LocalStore {
  experiments: GameDayExperimentSnapshot[];
  ledgers: Record<string, GameDayLedgerEntry[]>;
  tamperedBackup: Record<string, GameDayLedgerEntry[]>;
}

const localExperiments = cloneExperiments();
const localStore: LocalStore = {
  experiments: localExperiments,
  ledgers: buildSeedLedgers(localExperiments),
  tamperedBackup: {}
};

function isInsideForgeIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.parent !== window && Boolean(
      (window as unknown as { __BRIDGE__?: unknown }).__BRIDGE__ ||
      document.referrer.includes('atlassian.net')
    );
  } catch {
    return false;
  }
}

async function invokeBridge<T>(functionKey: string, payload?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@forge/bridge');
  const res = await invoke<T>(functionKey, payload);
  return res as T;
}

function buildLocalWorkspaceState(experimentOrIssueKey?: string): WorkspaceState {
  const selected = findExperimentByKeyOrId(localStore.experiments, experimentOrIssueKey);
  const ledger = localStore.ledgers[selected.experimentId] ?? [];
  const verification = verifyLedgerChain(ledger);
  const evaluation = evaluateGameDayGate(selected, verification.valid);
  const blastRadius = simulateBlastRadius(selected);

  return {
    mode: 'STANDALONE_DEMO',
    activeIssueKey: selected.jiraIssueKey,
    activeProjectKey: 'CHAOS',
    experiments: localStore.experiments,
    selectedExperimentId: selected.experimentId,
    evaluation,
    blastRadius,
    ledger,
    verification,
    approvers: APPROVER_DIRECTORY
  };
}

function replaceLocalExperiment(
  updated: GameDayExperimentSnapshot,
  nextLedger: GameDayLedgerEntry[]
): void {
  localStore.experiments = localStore.experiments.map((e) =>
    e.experimentId === updated.experimentId ? updated : e
  );
  localStore.ledgers[updated.experimentId] = nextLedger;
  delete localStore.tamperedBackup[updated.experimentId];
}

export async function fetchWorkspaceState(experimentOrIssueKey?: string): Promise<WorkspaceState> {
  if (isInsideForgeIframe()) {
    try {
      return await invokeBridge<WorkspaceState>('getWorkspaceState', { experimentOrIssueKey });
    } catch {
      // Fall back gracefully to local deterministic engine
    }
  }
  return buildLocalWorkspaceState(experimentOrIssueKey);
}

export async function applyErrorBudgetRemediation(
  experimentOrIssueKey: string
): Promise<WorkspaceState> {
  if (isInsideForgeIframe()) {
    try {
      return await invokeBridge<WorkspaceState>('remediateErrorBudget', { experimentOrIssueKey });
    } catch {
      // Fallback
    }
  }
  const current = findExperimentByKeyOrId(localStore.experiments, experimentOrIssueKey);
  const updated = remediateErrorBudgetWindow(current);
  const nextLedger = appendLedgerEntry(localStore.ledgers[current.experimentId] ?? [], {
    experimentId: updated.experimentId,
    jiraIssueKey: updated.jiraIssueKey,
    eventType: 'ERROR_BUDGET_WINDOW_REMEDIATED',
    actorName: 'SRE Control Room',
    summary: `Shifted GameDay to healthy SLO window (${updated.errorBudget.errorBudgetRemainingPct}% reserve, ${updated.errorBudget.burnRate1h}x 1h burn).`,
    payload: {
      errorBudgetRemainingPct: updated.errorBudget.errorBudgetRemainingPct,
      burnRate1h: updated.errorBudget.burnRate1h,
      burnRate6h: updated.errorBudget.burnRate6h
    }
  });
  replaceLocalExperiment(updated, nextLedger);
  return buildLocalWorkspaceState(updated.experimentId);
}

export async function applyBlastRadiusTuning(
  experimentOrIssueKey: string,
  canaryTrafficPct = 5,
  regionalFailoverVerified = true
): Promise<WorkspaceState> {
  if (isInsideForgeIframe()) {
    try {
      return await invokeBridge<WorkspaceState>('tuneBlastRadius', {
        experimentOrIssueKey,
        canaryTrafficPct,
        regionalFailoverVerified
      });
    } catch {
      // Fallback
    }
  }
  const current = findExperimentByKeyOrId(localStore.experiments, experimentOrIssueKey);
  const updated = tuneBlastRadius(current, { canaryTrafficPct, regionalFailoverVerified });
  const nextLedger = appendLedgerEntry(localStore.ledgers[current.experimentId] ?? [], {
    experimentId: updated.experimentId,
    jiraIssueKey: updated.jiraIssueKey,
    eventType: 'BLAST_RADIUS_TUNED',
    actorName: 'SRE Control Room',
    summary: `Tuned canary slice to ${updated.canaryTrafficPct}% with multi-AZ failover ${updated.regionalFailoverVerified ? 'verified' : 'unverified'}.`,
    payload: {
      canaryTrafficPct: updated.canaryTrafficPct,
      regionalFailoverVerified: updated.regionalFailoverVerified
    }
  });
  replaceLocalExperiment(updated, nextLedger);
  return buildLocalWorkspaceState(updated.experimentId);
}

export async function applyTripwireAttachment(
  experimentOrIssueKey: string
): Promise<WorkspaceState> {
  if (isInsideForgeIframe()) {
    try {
      return await invokeBridge<WorkspaceState>('attachAutoAbortTripwire', { experimentOrIssueKey });
    } catch {
      // Fallback
    }
  }
  const current = findExperimentByKeyOrId(localStore.experiments, experimentOrIssueKey);
  const updated = attachAutoAbortTripwire(current);
  const nextLedger = appendLedgerEntry(localStore.ledgers[current.experimentId] ?? [], {
    experimentId: updated.experimentId,
    jiraIssueKey: updated.jiraIssueKey,
    eventType: 'TRIPWIRE_ATTACHED',
    actorName: 'SRE Control Room',
    summary: `Armed auto-abort SLO tripwire (p99 <= ${updated.tripwire.p99LatencyCeilingMs} ms, 5xx <= ${updated.tripwire.errorRate5xxCapPct}%, ${updated.tripwire.maxDurationMinutes}m cap).`,
    payload: {
      p99LatencyCeilingMs: updated.tripwire.p99LatencyCeilingMs,
      errorRate5xxCapPct: updated.tripwire.errorRate5xxCapPct,
      maxDurationMinutes: updated.tripwire.maxDurationMinutes
    }
  });
  replaceLocalExperiment(updated, nextLedger);
  return buildLocalWorkspaceState(updated.experimentId);
}

export async function applyIncidentResolution(
  experimentOrIssueKey: string,
  incidentIssueKey?: string
): Promise<WorkspaceState> {
  if (isInsideForgeIframe()) {
    try {
      return await invokeBridge<WorkspaceState>('resolveIncidentCollision', {
        experimentOrIssueKey,
        incidentIssueKey
      });
    } catch {
      // Fallback
    }
  }
  const current = findExperimentByKeyOrId(localStore.experiments, experimentOrIssueKey);
  const updated = resolveIncidentCollision(current, incidentIssueKey);
  const nextLedger = appendLedgerEntry(localStore.ledgers[current.experimentId] ?? [], {
    experimentId: updated.experimentId,
    jiraIssueKey: updated.jiraIssueKey,
    eventType: 'INCIDENT_COLLISION_CLEARED',
    actorName: 'Incident Commander',
    summary: `Confirmed Jira incident resolution (${incidentIssueKey ?? 'all open SEV-1/SEV-2'}) across Teamwork Graph path.`,
    payload: {
      incidentIssueKey: incidentIssueKey ?? 'ALL_BLOCKING'
    }
  });
  replaceLocalExperiment(updated, nextLedger);
  return buildLocalWorkspaceState(updated.experimentId);
}

export async function applyRollbackVerification(
  experimentOrIssueKey: string
): Promise<WorkspaceState> {
  if (isInsideForgeIframe()) {
    try {
      return await invokeBridge<WorkspaceState>('verifyRollbackAndSteadyState', { experimentOrIssueKey });
    } catch {
      // Fallback
    }
  }
  const current = findExperimentByKeyOrId(localStore.experiments, experimentOrIssueKey);
  const updated = verifyRollbackAndSteadyState(current, { rollbackRecoverySeconds: 12 });
  const nextLedger = appendLedgerEntry(localStore.ledgers[current.experimentId] ?? [], {
    experimentId: updated.experimentId,
    jiraIssueKey: updated.jiraIssueKey,
    eventType: 'ROLLBACK_DRILL_VERIFIED',
    actorName: 'SRE Control Room',
    summary: `Verified steady-state baseline and dry-run kill-switch drill (${updated.rollback.rollbackRecoverySeconds}s recovery < 30s).`,
    payload: {
      killSwitchCommand: updated.rollback.killSwitchCommand,
      rollbackRecoverySeconds: updated.rollback.rollbackRecoverySeconds
    }
  });
  replaceLocalExperiment(updated, nextLedger);
  return buildLocalWorkspaceState(updated.experimentId);
}

export async function submitDualQuorumClearance(
  input: IssueGameDayClearanceInput
): Promise<{ result: IssueClearanceResult; state: WorkspaceState }> {
  if (isInsideForgeIframe()) {
    try {
      const result = await invokeBridge<IssueClearanceResult>(
        'issueGameDayClearance',
        input as unknown as Record<string, unknown>
      );
      const state = await fetchWorkspaceState(input.experimentOrIssueKey);
      return { result, state };
    } catch {
      // Fallback
    }
  }
  const current = findExperimentByKeyOrId(localStore.experiments, input.experimentOrIssueKey);
  const currentLedger = localStore.ledgers[current.experimentId] ?? [];
  const result = issueGameDayClearance(current, currentLedger, input);
  if (result.ok) {
    replaceLocalExperiment(result.snapshot, result.ledger);
  }
  return {
    result,
    state: buildLocalWorkspaceState(current.experimentId)
  };
}

export function toggleLocalTamperDrill(experimentOrIssueKey: string): {
  tampered: boolean;
  state: WorkspaceState;
} {
  const current = findExperimentByKeyOrId(localStore.experiments, experimentOrIssueKey);
  const id = current.experimentId;
  const backup = localStore.tamperedBackup[id];

  if (backup) {
    localStore.ledgers[id] = backup;
    delete localStore.tamperedBackup[id];
    return {
      tampered: false,
      state: buildLocalWorkspaceState(id)
    };
  }

  const original = localStore.ledgers[id] ?? [];
  localStore.tamperedBackup[id] = JSON.parse(JSON.stringify(original)) as GameDayLedgerEntry[];
  const mutated = JSON.parse(JSON.stringify(original)) as GameDayLedgerEntry[];
  if (mutated.length > 0) {
    const targetIdx = mutated.length - 1;
    mutated[targetIdx].summary = `${mutated[targetIdx].summary} [UNAUTHORISED_BYPASS_EDIT]`;
  }
  localStore.ledgers[id] = mutated;

  return {
    tampered: true,
    state: buildLocalWorkspaceState(id)
  };
}

export async function invokeMcpJsonRpc(
  requestBody: string,
  activeExperimentKey: string
): Promise<{ response: JsonRpcResponse; state: WorkspaceState }> {
  if (isInsideForgeIframe()) {
    try {
      const response = await invokeBridge<JsonRpcResponse>('runMcpJsonRpc', { requestBody });
      const state = await fetchWorkspaceState(activeExperimentKey);
      return { response, state };
    } catch {
      // Fallback
    }
  }
  const outcome = handleMcpJsonRpcRequest(requestBody, {
    snapshots: localStore.experiments,
    ledgers: localStore.ledgers
  });
  if (outcome.updatedSnapshot && outcome.updatedLedger) {
    replaceLocalExperiment(outcome.updatedSnapshot, outcome.updatedLedger);
  }
  return {
    response: outcome.response,
    state: buildLocalWorkspaceState(activeExperimentKey)
  };
}

export function generateExportPacket(experimentOrIssueKey: string): {
  markdown: string;
  adfJson: string;
} {
  const snapshot = findExperimentByKeyOrId(localStore.experiments, experimentOrIssueKey);
  const ledger = localStore.ledgers[snapshot.experimentId] ?? [];
  const verification = verifyLedgerChain(ledger);
  const evaluation = evaluateGameDayGate(snapshot, verification.valid);
  const blast = simulateBlastRadius(snapshot);
  return {
    markdown: exportGameDayBriefMarkdown(snapshot, evaluation, blast, ledger, verification),
    adfJson: JSON.stringify(exportGameDayBriefAdf(snapshot, evaluation, blast, verification), null, 2)
  };
}
