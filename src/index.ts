import Resolver from '@forge/resolver';
import {
  evaluateGameDayGate,
  exportGameDayBriefAdf,
  exportGameDayBriefMarkdown,
  simulateBlastRadius,
  verifyLedgerChain
} from './engine/chaosGuardEngine';
import { findExperimentByKeyOrId } from './engine/fixtures';
import {
  buildForgeWorkspaceState,
  loadExperimentsAndLedgers,
  persistBlastRadiusTuning,
  persistErrorBudgetRemediation,
  persistExperimentAndLedger,
  persistGameDayClearance,
  persistIncidentCollisionResolution,
  persistRollbackVerification,
  persistTripwireAttachment
} from './forgeDataService';
import { executeMcpTool, handleMcpJsonRpcRequest } from './mcpHandler';
import type { IssueGameDayClearanceInput } from './engine/types';

const resolver = new Resolver();

resolver.define('getWorkspaceState', async (req) => {
  const payload = (req.payload ?? {}) as { experimentOrIssueKey?: string };
  const ctx = (req.context ?? {}) as {
    extension?: {
      issue?: { key?: string };
      project?: { key?: string };
    };
  };
  return buildForgeWorkspaceState({
    experimentOrIssueKey: payload.experimentOrIssueKey,
    issueKey: ctx.extension?.issue?.key ?? null,
    projectKey: ctx.extension?.project?.key ?? null
  });
});

resolver.define('remediateErrorBudget', async (req) => {
  const payload = (req.payload ?? {}) as {
    experimentOrIssueKey: string;
    errorBudgetRemainingPct?: number;
    burnRate1h?: number;
    burnRate6h?: number;
    actorName?: string;
  };
  return persistErrorBudgetRemediation(payload);
});

resolver.define('tuneBlastRadius', async (req) => {
  const payload = (req.payload ?? {}) as {
    experimentOrIssueKey: string;
    canaryTrafficPct?: number;
    regionalFailoverVerified?: boolean;
    actorName?: string;
  };
  return persistBlastRadiusTuning(payload);
});

resolver.define('attachAutoAbortTripwire', async (req) => {
  const payload = (req.payload ?? {}) as {
    experimentOrIssueKey: string;
    p99LatencyCeilingMs?: number;
    errorRate5xxCapPct?: number;
    maxDurationMinutes?: number;
    actorName?: string;
  };
  return persistTripwireAttachment(payload);
});

resolver.define('resolveIncidentCollision', async (req) => {
  const payload = (req.payload ?? {}) as {
    experimentOrIssueKey: string;
    incidentIssueKey?: string;
    actorName?: string;
  };
  return persistIncidentCollisionResolution(payload);
});

resolver.define('verifyRollbackAndSteadyState', async (req) => {
  const payload = (req.payload ?? {}) as {
    experimentOrIssueKey: string;
    rollbackRecoverySeconds?: number;
    actorName?: string;
  };
  return persistRollbackVerification(payload);
});

resolver.define('issueGameDayClearance', async (req) => {
  const payload = (req.payload ?? {}) as IssueGameDayClearanceInput;
  return persistGameDayClearance(payload);
});

resolver.define('runMcpJsonRpc', async (req) => {
  const payload = (req.payload ?? {}) as { requestBody?: string };
  const store = await loadExperimentsAndLedgers();
  const outcome = handleMcpJsonRpcRequest(payload.requestBody ?? '{}', store);
  if (outcome.updatedSnapshot && outcome.updatedLedger) {
    await persistExperimentAndLedger(
      outcome.updatedSnapshot,
      outcome.updatedLedger,
      store.snapshots
    );
  }
  return outcome.response;
});

resolver.define('runMcpTool', async (req) => {
  const payload = (req.payload ?? {}) as {
    tool?: string;
    args?: Record<string, unknown>;
  };
  const store = await loadExperimentsAndLedgers();
  const outcome = executeMcpTool(payload.tool ?? 'evaluate_gameday_gate', payload.args ?? {}, store);
  if (outcome.updatedSnapshot && outcome.updatedLedger) {
    await persistExperimentAndLedger(
      outcome.updatedSnapshot,
      outcome.updatedLedger,
      store.snapshots
    );
  }
  return outcome.execution;
});

resolver.define('exportClearancePacket', async (req) => {
  const payload = (req.payload ?? {}) as { experimentOrIssueKey?: string };
  const { snapshots, ledgers } = await loadExperimentsAndLedgers();
  const snapshot = findExperimentByKeyOrId(snapshots, payload.experimentOrIssueKey);
  const ledger = ledgers[snapshot.experimentId] ?? [];
  const verification = verifyLedgerChain(ledger);
  const evaluation = evaluateGameDayGate(snapshot, verification.valid);
  const blast = simulateBlastRadius(snapshot);

  return {
    experimentId: snapshot.experimentId,
    jiraIssueKey: snapshot.jiraIssueKey,
    markdown: exportGameDayBriefMarkdown(snapshot, evaluation, blast, ledger, verification),
    adf: exportGameDayBriefAdf(snapshot, evaluation, blast, verification),
    ledger,
    verification
  };
});

export const handler = resolver.getDefinitions();
export {
  evaluateGameDayGateAction,
  issueGameDayClearanceAction,
  mcpWebtriggerHandler,
  onJiraIssueEvent,
  simulateBlastRadiusAction
} from './rovoActions';
