import {
  evaluateGameDayGate,
  issueGameDayClearance,
  simulateBlastRadius,
  verifyLedgerChain
} from './engine/chaosGuardEngine';
import { findExperimentByKeyOrId } from './engine/fixtures';
import type {
  FaultInjectionType,
  GameDayExperimentSnapshot,
  GameDayLedgerEntry,
  McpToolExecutionResult
} from './engine/types';

export interface McpStoreContext {
  snapshots: GameDayExperimentSnapshot[];
  ledgers: Record<string, GameDayLedgerEntry[]>;
}

export interface McpToolOutcome {
  execution: McpToolExecutionResult;
  updatedSnapshot?: GameDayExperimentSnapshot;
  updatedLedger?: GameDayLedgerEntry[];
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export interface JsonRpcOutcome {
  response: JsonRpcResponse;
  updatedSnapshot?: GameDayExperimentSnapshot;
  updatedLedger?: GameDayLedgerEntry[];
}

const VALID_FAULT_TYPES: FaultInjectionType[] = [
  'AZ_BLACKHOLE',
  'LATENCY_INJECTION',
  'DB_REPLICA_FAILOVER',
  'CACHE_EVICTION_STORM'
];

export const MCP_TOOL_DEFINITIONS = [
  {
    name: 'evaluate_gameday_gate',
    description:
      'Evaluate an SRE fault-injection GameDay experiment across all 6 deterministic safety gates (30-day error-budget reserve & burn rate, blast-radius canary cap, auto-abort SLO tripwires, Teamwork Graph SEV-1/SEV-2 collision check, kill-switch rollback verification, and dual-quorum sign-off).',
    inputSchema: {
      type: 'object',
      properties: {
        experimentOrIssueKey: {
          type: 'string',
          description: 'Experiment ID or Jira GameDay ticket key (e.g. CHAOS-412, CHAOS-419, CHAOS-425, CHAOS-407).'
        }
      },
      required: ['experimentOrIssueKey']
    }
  },
  {
    name: 'simulate_blast_radius',
    description:
      'Traverse Atlassian Teamwork Graph service dependencies for a fault-injection target, compute projected affected RPS and p99 latency across upstream and downstream microservices, list owning Jira squads and open SEV-1/SEV-2 collisions, and recommend safe canary parameters.',
    inputSchema: {
      type: 'object',
      properties: {
        experimentOrIssueKey: {
          type: 'string',
          description: 'Experiment ID or Jira GameDay ticket key to simulate.'
        },
        canaryTrafficPct: {
          type: 'number',
          description: 'Optional simulated canary traffic percentage (e.g. 5 or 10).'
        },
        faultType: {
          type: 'string',
          enum: VALID_FAULT_TYPES,
          description: 'Optional fault injection mode to simulate.'
        }
      },
      required: ['experimentOrIssueKey']
    }
  },
  {
    name: 'issue_gameday_clearance',
    description:
      'Seal an SRE Lead + Service Owner dual-quorum GameDay Clearance Receipt into the FIPS 180-4 SHA-256 Audit Ledger once all 5 technical safety gates pass, enforcing strict separation of duties.',
    inputSchema: {
      type: 'object',
      properties: {
        experimentOrIssueKey: {
          type: 'string',
          description: 'Experiment ID or Jira GameDay ticket key receiving clearance.'
        },
        sreLeadId: { type: 'string', description: 'Atlassian account ID of approving SRE Lead.' },
        sreLeadName: { type: 'string', description: 'Display name of approving SRE Lead.' },
        serviceOwnerId: { type: 'string', description: 'Atlassian account ID of approving Service Owner.' },
        serviceOwnerName: { type: 'string', description: 'Display name of approving Service Owner.' },
        clearanceRemarks: { type: 'string', description: 'Maintenance window and pager verification remarks.' }
      },
      required: [
        'experimentOrIssueKey',
        'sreLeadId',
        'sreLeadName',
        'serviceOwnerId',
        'serviceOwnerName',
        'clearanceRemarks'
      ]
    }
  }
];

function normalizeToolName(rawName: string): string {
  return rawName.trim().toLowerCase().replace(/-/g, '_');
}

export function executeMcpTool(
  toolName: string,
  args: Record<string, unknown>,
  store: McpStoreContext
): McpToolOutcome {
  const normalized = normalizeToolName(toolName);
  const keyArg = typeof args.experimentOrIssueKey === 'string' ? args.experimentOrIssueKey : 'CHAOS-412';
  const snapshot = findExperimentByKeyOrId(store.snapshots, keyArg);
  const ledger = store.ledgers[snapshot.experimentId] ?? [];
  const verification = verifyLedgerChain(ledger);

  if (normalized === 'evaluate_gameday_gate') {
    const evaluation = evaluateGameDayGate(snapshot, verification.valid);
    const failedGates = evaluation.gates.filter((g) => g.status === 'FAIL').map((g) => g.gateId);
    return {
      execution: {
        tool: 'evaluate_gameday_gate',
        ok: true,
        summary: `${snapshot.jiraIssueKey} (${snapshot.targetServiceId}): ${evaluation.overallVerdict} (${evaluation.readinessScore}/100, ${evaluation.passedTechnicalGates}/5 technical gates passing, ledger ${verification.valid ? 'VERIFIED' : 'TAMPERED'}).`,
        data: {
          experimentId: snapshot.experimentId,
          jiraIssueKey: snapshot.jiraIssueKey,
          targetServiceId: snapshot.targetServiceId,
          faultType: snapshot.faultType,
          overallVerdict: evaluation.overallVerdict,
          readinessScore: evaluation.readinessScore,
          passedTechnicalGates: evaluation.passedTechnicalGates,
          failedGateIds: failedGates,
          effectiveBurnRate: evaluation.effectiveBurnRate,
          errorBudgetRemainingPct: snapshot.errorBudget.errorBudgetRemainingPct,
          blockingIncidentsCount: evaluation.blockingIncidents.length,
          ledgerValid: verification.valid,
          ledgerHeadHash: verification.headHash,
          gates: evaluation.gates
        }
      }
    };
  }

  if (normalized === 'simulate_blast_radius') {
    const rawCanary = args.canaryTrafficPct;
    const canaryTrafficPct =
      typeof rawCanary === 'number'
        ? rawCanary
        : typeof rawCanary === 'string' && rawCanary.trim() !== ''
          ? Number(rawCanary)
          : undefined;

    const rawFault = typeof args.faultType === 'string' ? args.faultType.toUpperCase() : undefined;
    const faultType =
      rawFault && (VALID_FAULT_TYPES as string[]).includes(rawFault)
        ? (rawFault as FaultInjectionType)
        : undefined;

    const simulation = simulateBlastRadius(snapshot, {
      canaryTrafficPct: Number.isFinite(canaryTrafficPct) ? canaryTrafficPct : undefined,
      faultType
    });

    return {
      execution: {
        tool: 'simulate_blast_radius',
        ok: true,
        summary: `Simulated ${simulation.faultType} on ${simulation.targetServiceId} at ${simulation.simulatedCanaryPct}% canary: ${simulation.totalProjectedAffectedRps.toLocaleString('en-US')} impacted RPS across ${simulation.impactedSquadsCount} Teamwork Graph squads, ${simulation.openBlockingSevCount} open SEV-1/2 collisions (${simulation.safeUnderPolicy ? 'POLICY SAFE' : 'REQUIRES REMEDIATION'}).`,
        data: {
          ...simulation
        }
      }
    };
  }

  if (normalized === 'issue_gameday_clearance') {
    const clearance = issueGameDayClearance(snapshot, ledger, {
      experimentOrIssueKey: snapshot.jiraIssueKey,
      sreLeadId: String(args.sreLeadId ?? ''),
      sreLeadName: String(args.sreLeadName ?? ''),
      serviceOwnerId: String(args.serviceOwnerId ?? ''),
      serviceOwnerName: String(args.serviceOwnerName ?? ''),
      clearanceRemarks: String(args.clearanceRemarks ?? '')
    });

    if (!clearance.ok) {
      return {
        execution: {
          tool: 'issue_gameday_clearance',
          ok: false,
          summary: clearance.error ?? 'Dual-quorum clearance rejected.',
          data: {
            experimentId: snapshot.experimentId,
            jiraIssueKey: snapshot.jiraIssueKey,
            overallVerdict: clearance.evaluation.overallVerdict,
            error: clearance.error
          }
        }
      };
    }

    return {
      execution: {
        tool: 'issue_gameday_clearance',
        ok: true,
        summary: `Dual-quorum GameDay Clearance sealed for ${clearance.snapshot.jiraIssueKey}. Receipt SHA-256: ${clearance.receiptHash?.slice(0, 16)}...`,
        data: {
          experimentId: clearance.snapshot.experimentId,
          jiraIssueKey: clearance.snapshot.jiraIssueKey,
          overallVerdict: clearance.evaluation.overallVerdict,
          readinessScore: clearance.evaluation.readinessScore,
          receiptHash: clearance.receiptHash,
          dualQuorum: clearance.snapshot.dualQuorum,
          ledgerEntries: clearance.ledger.length
        }
      },
      updatedSnapshot: clearance.snapshot,
      updatedLedger: clearance.ledger
    };
  }

  return {
    execution: {
      tool: toolName,
      ok: false,
      summary: `Unknown ChaosGuard MCP tool "${toolName}".`,
      data: {
        availableTools: MCP_TOOL_DEFINITIONS.map((t) => t.name)
      }
    }
  };
}

export function handleMcpJsonRpcRequest(
  rawBody: string,
  store: McpStoreContext
): JsonRpcOutcome {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return {
      response: {
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32700,
          message: 'Parse error: request body must be valid JSON-RPC 2.0'
        }
      }
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      response: {
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32600,
          message: 'Invalid Request: expected JSON-RPC 2.0 object'
        }
      }
    };
  }

  const req = parsed as {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  };

  const id = req.id ?? null;
  if (req.jsonrpc !== '2.0' || typeof req.method !== 'string') {
    return {
      response: {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32600,
          message: 'Invalid Request: missing jsonrpc="2.0" or method string'
        }
      }
    };
  }

  if (req.method === 'initialize') {
    return {
      response: {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2025-03-26',
          capabilities: {
            tools: { listChanged: false }
          },
          serverInfo: {
            name: 'chaosguard-rovo-mcp',
            version: '1.0.0'
          }
        }
      }
    };
  }

  if (req.method === 'tools/list') {
    return {
      response: {
        jsonrpc: '2.0',
        id,
        result: {
          tools: MCP_TOOL_DEFINITIONS
        }
      }
    };
  }

  if (req.method === 'tools/call') {
    const params = req.params ?? {};
    const toolName = typeof params.name === 'string' ? params.name : '';
    const toolArgs =
      params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
        ? (params.arguments as Record<string, unknown>)
        : {};

    if (!toolName) {
      return {
        response: {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32602,
            message: 'Invalid params: tools/call requires params.name'
          }
        }
      };
    }

    const knownNames = new Set(MCP_TOOL_DEFINITIONS.map((t) => t.name));
    const normalized = normalizeToolName(toolName);
    if (!knownNames.has(normalized)) {
      return {
        response: {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32602,
            message: `Unknown MCP tool "${toolName}"`
          }
        }
      };
    }

    const outcome = executeMcpTool(toolName, toolArgs, store);
    return {
      response: {
        jsonrpc: '2.0',
        id,
        result: {
          isError: !outcome.execution.ok,
          content: [
            {
              type: 'text',
              text: outcome.execution.summary
            }
          ],
          structuredContent: outcome.execution.data
        }
      },
      updatedSnapshot: outcome.updatedSnapshot,
      updatedLedger: outcome.updatedLedger
    };
  }

  return {
    response: {
      jsonrpc: '2.0',
      id,
      error: {
        code: -32601,
        message: `Method not found: ${req.method}`
      }
    }
  };
}
