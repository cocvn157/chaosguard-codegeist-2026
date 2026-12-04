import { describe, expect, it } from 'vitest';
import {
  appendLedgerEntry,
  buildSeedLedgers,
  evaluateGameDayGate,
  issueGameDayClearance,
  POLICY_LIMITS,
  verifyLedgerChain
} from '../src/engine/chaosGuardEngine';
import { cloneExperiments, findExperimentByKeyOrId } from '../src/engine/fixtures';
import { executeMcpTool, handleMcpJsonRpcRequest, MCP_TOOL_DEFINITIONS } from '../src/mcpHandler';

function makeStore() {
  const snapshots = cloneExperiments();
  const ledgers = buildSeedLedgers(snapshots);
  return { snapshots, ledgers };
}

describe('FIPS 180-4 SHA-256 Audit Ledger & Tamper Drill', () => {
  it('links genesis entry to 64-zero previousHash and chains subsequent entries', () => {
    const ledger1 = appendLedgerEntry([], {
      experimentId: 'EXP-TEST-1',
      jiraIssueKey: 'CHAOS-999',
      eventType: 'EXPERIMENT_REGISTERED',
      actorName: 'Tester',
      summary: 'Genesis registration',
      payload: { canary: 5 },
      timestampIso: '2026-12-04T00:00:00Z'
    });
    const ledger2 = appendLedgerEntry(ledger1, {
      experimentId: 'EXP-TEST-1',
      jiraIssueKey: 'CHAOS-999',
      eventType: 'TRIPWIRE_ATTACHED',
      actorName: 'Tester',
      summary: 'Armed tripwire',
      payload: { p99: 320 },
      timestampIso: '2026-12-04T00:05:00Z'
    });

    expect(ledger2[0].previousHash).toBe(POLICY_LIMITS.GENESIS_PREVIOUS_HASH);
    expect(ledger2[1].previousHash).toBe(ledger2[0].entryHash);
    const ver = verifyLedgerChain(ledger2);
    expect(ver.valid).toBe(true);
    expect(ver.totalEntries).toBe(2);
    expect(ver.headHash).toBe(ledger2[1].entryHash);
  });

  it('flags empty ledger as invalid', () => {
    const ver = verifyLedgerChain([]);
    expect(ver.valid).toBe(false);
    expect(ver.brokenAtSequence).toBe(1);
  });

  it('detects summary payload tampering on any entry', () => {
    const { snapshots, ledgers } = makeStore();
    const exp = findExperimentByKeyOrId(snapshots, 'CHAOS-407');
    const tampered = JSON.parse(JSON.stringify(ledgers[exp.experimentId]));
    tampered[1].summary = 'Silent bypass edit';
    const ver = verifyLedgerChain(tampered);
    expect(ver.valid).toBe(false);
    expect(ver.brokenAtSequence).toBe(2);
    expect(ver.reason).toContain('Tampered payload detected');
  });

  it('detects broken previousHash link', () => {
    const { snapshots, ledgers } = makeStore();
    const exp = findExperimentByKeyOrId(snapshots, 'CHAOS-407');
    const tampered = JSON.parse(JSON.stringify(ledgers[exp.experimentId]));
    tampered[1].previousHash = 'f'.repeat(64);
    const ver = verifyLedgerChain(tampered);
    expect(ver.valid).toBe(false);
    expect(ver.brokenAtSequence).toBe(2);
    expect(ver.reason).toContain('Broken hash link');
  });

  it('detects sequence tampering', () => {
    const { snapshots, ledgers } = makeStore();
    const exp = findExperimentByKeyOrId(snapshots, 'CHAOS-407');
    const tampered = JSON.parse(JSON.stringify(ledgers[exp.experimentId]));
    tampered[0].sequence = 9;
    const ver = verifyLedgerChain(tampered);
    expect(ver.valid).toBe(false);
    expect(ver.reason).toContain('Sequence mismatch');
  });

  it('forces fail-closed BLOCKED (0/100) verdict when ledger is tampered', () => {
    const { snapshots } = makeStore();
    const exp = findExperimentByKeyOrId(snapshots, 'CHAOS-407');
    const ev = evaluateGameDayGate(exp, false);
    expect(ev.overallVerdict).toBe('BLOCKED');
    expect(ev.readinessScore).toBe(0);
    expect(ev.gates[5].status).toBe('FAIL');
  });

  it('rejects dual-quorum clearance when audit ledger chain is tampered', () => {
    const { snapshots, ledgers } = makeStore();
    const exp = findExperimentByKeyOrId(snapshots, 'CHAOS-419');
    const tampered = JSON.parse(JSON.stringify(ledgers[exp.experimentId]));
    tampered[0].summary = 'Altered genesis';
    const res = issueGameDayClearance(exp, tampered, {
      experimentOrIssueKey: 'CHAOS-419',
      sreLeadId: 'acct-sre-elena',
      sreLeadName: 'Elena Rostova',
      serviceOwnerId: 'acct-owner-kenji',
      serviceOwnerName: 'Kenji Takahashi',
      clearanceRemarks: 'Attempting sign-off on tampered chain'
    });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('Tampered payload detected');
  });
});

describe('Rovo MCP JSON-RPC 2.0 Server & Typed Tools', () => {
  it('exposes exactly 3 MCP tools with required schemas', () => {
    expect(MCP_TOOL_DEFINITIONS.map((t) => t.name)).toEqual([
      'evaluate_gameday_gate',
      'simulate_blast_radius',
      'issue_gameday_clearance'
    ]);
  });

  it('handles JSON-RPC initialize method', () => {
    const store = makeStore();
    const res = handleMcpJsonRpcRequest(
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      store
    );
    expect(res.response.error).toBeUndefined();
    const result = res.response.result as { serverInfo: { name: string }; protocolVersion: string };
    expect(result.serverInfo.name).toBe('chaosguard-rovo-mcp');
    expect(result.protocolVersion).toBe('2025-03-26');
  });

  it('handles JSON-RPC tools/list method', () => {
    const store = makeStore();
    const res = handleMcpJsonRpcRequest(
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      store
    );
    const result = res.response.result as { tools: Array<{ name: string }> };
    expect(result.tools).toHaveLength(3);
  });

  it('executes evaluate_gameday_gate via JSON-RPC tools/call for CHAOS-412', () => {
    const store = makeStore();
    const res = handleMcpJsonRpcRequest(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: {
          name: 'evaluate_gameday_gate',
          arguments: { experimentOrIssueKey: 'CHAOS-412' }
        }
      }),
      store
    );
    const result = res.response.result as {
      isError: boolean;
      structuredContent: { overallVerdict: string; blockingIncidentsCount: number };
    };
    expect(result.isError).toBe(false);
    expect(result.structuredContent.overallVerdict).toBe('BLOCKED');
    expect(result.structuredContent.blockingIncidentsCount).toBe(1);
  });

  it('accepts hyphenated Forge action alias evaluate-gameday-gate', () => {
    const store = makeStore();
    const out = executeMcpTool('evaluate-gameday-gate', { experimentOrIssueKey: 'CHAOS-419' }, store);
    expect(out.execution.ok).toBe(true);
    expect(out.execution.data.overallVerdict).toBe('HOLD_FOR_QUORUM');
  });

  it('executes simulate_blast_radius with numeric and string canaryTrafficPct overrides', () => {
    const store = makeStore();
    const outNum = executeMcpTool(
      'simulate_blast_radius',
      { experimentOrIssueKey: 'CHAOS-412', canaryTrafficPct: 5, faultType: 'AZ_BLACKHOLE' },
      store
    );
    const outStr = executeMcpTool(
      'simulate_blast_radius',
      { experimentOrIssueKey: 'CHAOS-412', canaryTrafficPct: '5', faultType: 'az_blackhole' },
      store
    );
    expect(outNum.execution.ok).toBe(true);
    expect(outNum.execution.data.simulatedCanaryPct).toBe(5);
    expect(outNum.execution.data.totalProjectedAffectedRps).toBe(
      outStr.execution.data.totalProjectedAffectedRps
    );
  });

  it('seals dual-quorum clearance via JSON-RPC issue_gameday_clearance for CHAOS-419 and returns updated ledger', () => {
    const store = makeStore();
    const res = handleMcpJsonRpcRequest(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: {
          name: 'issue_gameday_clearance',
          arguments: {
            experimentOrIssueKey: 'CHAOS-419',
            sreLeadId: 'acct-sre-elena',
            sreLeadName: 'Elena Rostova',
            serviceOwnerId: 'acct-owner-priya',
            serviceOwnerName: 'Priya Subramanian',
            clearanceRemarks: 'Verified search ranker latency tripwire and 14s kill-switch.'
          }
        }
      }),
      store
    );
    const result = res.response.result as {
      isError: boolean;
      structuredContent: { overallVerdict: string; receiptHash: string };
    };
    expect(result.isError).toBe(false);
    expect(result.structuredContent.overallVerdict).toBe('CLEARED_FOR_GAMEDAY');
    expect(result.structuredContent.receiptHash).toMatch(/^[a-f0-9]{64}$/);
    expect(res.updatedSnapshot?.dualQuorum).not.toBeNull();
    expect(res.updatedLedger?.length).toBe(2);
  });

  it('returns structured isError=true when issue_gameday_clearance is called on blocked CHAOS-412', () => {
    const store = makeStore();
    const res = handleMcpJsonRpcRequest(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 13,
        method: 'tools/call',
        params: {
          name: 'issue_gameday_clearance',
          arguments: {
            experimentOrIssueKey: 'CHAOS-412',
            sreLeadId: 'acct-sre-elena',
            sreLeadName: 'Elena Rostova',
            serviceOwnerId: 'acct-owner-kenji',
            serviceOwnerName: 'Kenji Takahashi',
            clearanceRemarks: 'Attempt clearance while gates blocked.'
          }
        }
      }),
      store
    );
    const result = res.response.result as { isError: boolean };
    expect(result.isError).toBe(true);
    expect(res.updatedSnapshot).toBeUndefined();
  });

  it('returns -32700 parse error for invalid JSON body', () => {
    const res = handleMcpJsonRpcRequest('{not-json', makeStore());
    expect(res.response.error?.code).toBe(-32700);
  });

  it('returns -32600 invalid request for array or wrong jsonrpc version', () => {
    expect(handleMcpJsonRpcRequest('[]', makeStore()).response.error?.code).toBe(-32600);
    expect(
      handleMcpJsonRpcRequest(JSON.stringify({ jsonrpc: '1.0', id: 1, method: 'initialize' }), makeStore())
        .response.error?.code
    ).toBe(-32600);
  });

  it('returns -32601 for unknown JSON-RPC method', () => {
    const res = handleMcpJsonRpcRequest(
      JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'resources/read' }),
      makeStore()
    );
    expect(res.response.error?.code).toBe(-32601);
  });

  it('returns -32602 for missing or unknown tool name in tools/call', () => {
    expect(
      handleMcpJsonRpcRequest(
        JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: {} }),
        makeStore()
      ).response.error?.code
    ).toBe(-32602);
    expect(
      handleMcpJsonRpcRequest(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 9,
          method: 'tools/call',
          params: { name: 'nonexistent_tool' }
        }),
        makeStore()
      ).response.error?.code
    ).toBe(-32602);
  });

  it('returns ok=false with availableTools list when calling executeMcpTool directly with unknown name', () => {
    const out = executeMcpTool('fake_tool', {}, makeStore());
    expect(out.execution.ok).toBe(false);
    expect(out.execution.data.availableTools).toHaveLength(3);
  });
});
