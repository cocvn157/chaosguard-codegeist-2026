import {
  loadExperimentsAndLedgers,
  persistExperimentAndLedger,
  persistGameDayClearance,
  recordJiraTriggerAudit
} from './forgeDataService';
import { executeMcpTool, handleMcpJsonRpcRequest } from './mcpHandler';

function extractPayload(event: unknown): Record<string, unknown> {
  if (!event || typeof event !== 'object') return {};
  const obj = event as Record<string, unknown>;
  if (obj.payload && typeof obj.payload === 'object') {
    return obj.payload as Record<string, unknown>;
  }
  return obj;
}

export async function evaluateGameDayGateAction(event: unknown) {
  const args = extractPayload(event);
  const store = await loadExperimentsAndLedgers();
  return executeMcpTool('evaluate_gameday_gate', args, store).execution;
}

export async function simulateBlastRadiusAction(event: unknown) {
  const args = extractPayload(event);
  const store = await loadExperimentsAndLedgers();
  return executeMcpTool('simulate_blast_radius', args, store).execution;
}

export async function issueGameDayClearanceAction(event: unknown) {
  const args = extractPayload(event);
  const persisted = await persistGameDayClearance({
    experimentOrIssueKey: String(args.experimentOrIssueKey ?? 'CHAOS-412'),
    sreLeadId: String(args.sreLeadId ?? ''),
    sreLeadName: String(args.sreLeadName ?? ''),
    serviceOwnerId: String(args.serviceOwnerId ?? ''),
    serviceOwnerName: String(args.serviceOwnerName ?? ''),
    clearanceRemarks: String(args.clearanceRemarks ?? ''),
    postJiraComment: Boolean(args.postJiraComment)
  });

  const store = await loadExperimentsAndLedgers();
  if (!persisted.ok) {
    return executeMcpTool('issue_gameday_clearance', args, store).execution;
  }

  return executeMcpTool(
    'evaluate_gameday_gate',
    { experimentOrIssueKey: persisted.snapshot.experimentId },
    store
  ).execution;
}

export async function onJiraIssueEvent(event: unknown) {
  const payload = extractPayload(event);
  const issueObj = (payload.issue ?? {}) as { key?: string };
  const issueKey = typeof issueObj.key === 'string' ? issueObj.key : 'CHAOS-412';
  return recordJiraTriggerAudit(issueKey);
}

export async function mcpWebtriggerHandler(request: {
  method?: string;
  body?: string;
}) {
  if (request.method && request.method.toUpperCase() !== 'POST') {
    return {
      statusCode: 405,
      headers: { 'Content-Type': ['application/json'] },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Method Not Allowed: POST JSON-RPC 2.0 required' }
      })
    };
  }

  const store = await loadExperimentsAndLedgers();
  const outcome = handleMcpJsonRpcRequest(request.body ?? '', store);

  if (outcome.updatedSnapshot && outcome.updatedLedger) {
    await persistExperimentAndLedger(
      outcome.updatedSnapshot,
      outcome.updatedLedger,
      store.snapshots
    );
  }

  return {
    statusCode: outcome.response.error ? 400 : 200,
    headers: { 'Content-Type': ['application/json'] },
    body: JSON.stringify(outcome.response)
  };
}
