export type ServiceTier = 'Tier-0' | 'Tier-1' | 'Tier-2';

export type FaultInjectionType =
  | 'AZ_BLACKHOLE'
  | 'LATENCY_INJECTION'
  | 'DB_REPLICA_FAILOVER'
  | 'CACHE_EVICTION_STORM';

export type IncidentSeverity = 'SEV-1' | 'SEV-2' | 'SEV-3';
export type IncidentStatus = 'OPEN' | 'MITIGATED' | 'RESOLVED';

export type GateId =
  | 'ERROR_BUDGET_RESERVE_GATE'
  | 'BLAST_RADIUS_TRAFFIC_GATE'
  | 'AUTO_ABORT_TRIPWIRE_GATE'
  | 'ACTIVE_INCIDENT_COLLISION_GATE'
  | 'ROLLBACK_STEADY_STATE_GATE'
  | 'DUAL_QUORUM_GAMEDAY_GATE';

export type GateStatus = 'PASS' | 'FAIL' | 'PENDING_QUORUM';

export type OverallVerdict = 'BLOCKED' | 'HOLD_FOR_QUORUM' | 'CLEARED_FOR_GAMEDAY';

export type ApproverRole = 'SRE_LEAD' | 'SERVICE_OWNER';

export interface ApproverProfile {
  accountId: string;
  displayName: string;
  role: ApproverRole;
  squad: string;
  teamUrn: string;
  onCallBadge: string;
}

export interface LinkedIncident {
  issueKey: string;
  incidentUrn: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  summary: string;
  openedAtIso: string;
  commanderName: string;
}

export interface ServiceTopologyNode {
  serviceId: string;
  serviceName: string;
  serviceUrn: string;
  tier: ServiceTier;
  relation: 'UPSTREAM' | 'TARGET' | 'DOWNSTREAM';
  owningSquad: string;
  teamUrn: string;
  jiraProjectKey: string;
  baselineRps: number;
  trafficShareMultiplier: number;
  p99BaselineMs: number;
  activeIncidents: LinkedIncident[];
}

export interface ErrorBudgetTelemetry {
  sloTargetPct: number;
  windowDays: 30;
  errorBudgetRemainingPct: number;
  burnRate1h: number;
  burnRate6h: number;
  monitoringSource: string;
}

export interface AutoAbortTripwireConfig {
  autoAbortEnabled: boolean;
  p99LatencyCeilingMs: number;
  maxAllowedP99Ms: number;
  errorRate5xxCapPct: number;
  maxDurationMinutes: number;
  tripwireEngine: string;
}

export interface RollbackReadinessConfig {
  steadyStateHypothesis: string;
  steadyStateBaselineVerified: boolean;
  killSwitchCommand: string;
  killSwitchTested: boolean;
  rollbackRecoverySeconds: number;
  lastDrillIso: string | null;
}

export interface DualQuorumApproval {
  sreLeadId: string;
  sreLeadName: string;
  serviceOwnerId: string;
  serviceOwnerName: string;
  clearanceRemarks: string;
  approvedAtIso: string;
  receiptHash: string;
}

export interface GameDayExperimentSnapshot {
  experimentId: string;
  jiraIssueKey: string;
  jiraIssueUrn: string;
  title: string;
  environment: string;
  regionZone: string;
  scheduledWindowUtc: string;
  authorId: string;
  authorName: string;
  authorRole: string;
  faultType: FaultInjectionType;
  faultParameterLabel: string;
  targetServiceId: string;
  targetServiceName: string;
  targetServiceTier: ServiceTier;
  canaryTrafficPct: number;
  regionalFailoverVerified: boolean;
  runbookPageId: string;
  runbookTitle: string;
  runbookUrn: string;
  errorBudget: ErrorBudgetTelemetry;
  tripwire: AutoAbortTripwireConfig;
  rollback: RollbackReadinessConfig;
  topology: ServiceTopologyNode[];
  dualQuorum: DualQuorumApproval | null;
}

export interface GateCheckResult {
  gateId: GateId;
  title: string;
  status: GateStatus;
  summary: string;
  metricValue: string;
  policyLimit: string;
  blockingReasons: string[];
  remediationHint: string | null;
}

export interface GameDayGateEvaluation {
  experimentId: string;
  jiraIssueKey: string;
  overallVerdict: OverallVerdict;
  readinessScore: number;
  passedTechnicalGates: number;
  totalTechnicalGates: 5;
  ledgerIntegrityValid: boolean;
  effectiveBurnRate: number;
  errorBudgetTotalMinutes30d: number;
  errorBudgetRemainingMinutes: number;
  estimatedAffectedRps: number;
  totalImpactedDownstreamRps: number;
  blockingIncidents: Array<{
    serviceId: string;
    serviceName: string;
    owningSquad: string;
    incident: LinkedIncident;
  }>;
  gates: GateCheckResult[];
  evaluatedAtIso: string;
}

export interface BlastRadiusNodeProjection {
  serviceId: string;
  serviceName: string;
  serviceUrn: string;
  tier: ServiceTier;
  relation: 'UPSTREAM' | 'TARGET' | 'DOWNSTREAM';
  owningSquad: string;
  teamUrn: string;
  jiraProjectKey: string;
  baselineRps: number;
  projectedImpactedRps: number;
  projectedP99Ms: number;
  hasBlockingSev: boolean;
  openBlockingIncidents: LinkedIncident[];
  advisoryIncidents: LinkedIncident[];
}

export interface TeamworkBlastRadiusSimulation {
  experimentId: string;
  jiraIssueKey: string;
  targetServiceId: string;
  targetServiceName: string;
  faultType: FaultInjectionType;
  simulatedCanaryPct: number;
  regionalFailoverVerified: boolean;
  tier0ExposedWithoutFailover: boolean;
  totalProjectedAffectedRps: number;
  impactedSquadsCount: number;
  openBlockingSevCount: number;
  recommendedCanaryPct: number;
  safeUnderPolicy: boolean;
  runbookRef: {
    pageId: string;
    title: string;
    urn: string;
  };
  nodes: BlastRadiusNodeProjection[];
}

export type LedgerEventType =
  | 'EXPERIMENT_REGISTERED'
  | 'ERROR_BUDGET_WINDOW_REMEDIATED'
  | 'BLAST_RADIUS_TUNED'
  | 'TRIPWIRE_ATTACHED'
  | 'INCIDENT_COLLISION_CLEARED'
  | 'ROLLBACK_DRILL_VERIFIED'
  | 'JIRA_TRIGGER_SYNCED'
  | 'GAMEDAY_CLEARANCE_SEALED';

export interface GameDayLedgerEntry {
  sequence: number;
  timestampIso: string;
  experimentId: string;
  jiraIssueKey: string;
  eventType: LedgerEventType;
  actorName: string;
  summary: string;
  payloadDigest: string;
  previousHash: string;
  entryHash: string;
}

export interface LedgerVerificationResult {
  valid: boolean;
  totalEntries: number;
  brokenAtSequence: number | null;
  reason: string;
  headHash: string;
}

export interface IssueGameDayClearanceInput {
  experimentOrIssueKey: string;
  sreLeadId: string;
  sreLeadName: string;
  serviceOwnerId: string;
  serviceOwnerName: string;
  clearanceRemarks: string;
  postJiraComment?: boolean;
}

export interface IssueClearanceResult {
  ok: boolean;
  error?: string;
  snapshot: GameDayExperimentSnapshot;
  evaluation: GameDayGateEvaluation;
  ledger: GameDayLedgerEntry[];
  verification: LedgerVerificationResult;
  receiptHash?: string;
  jiraCommentPosted?: boolean;
}

export interface WorkspaceState {
  mode: 'FORGE_LIVE' | 'STANDALONE_DEMO';
  activeIssueKey: string | null;
  activeProjectKey: string | null;
  experiments: GameDayExperimentSnapshot[];
  selectedExperimentId: string;
  evaluation: GameDayGateEvaluation;
  blastRadius: TeamworkBlastRadiusSimulation;
  ledger: GameDayLedgerEntry[];
  verification: LedgerVerificationResult;
  approvers: ApproverProfile[];
}

export interface McpToolExecutionResult {
  tool: string;
  ok: boolean;
  summary: string;
  data: Record<string, unknown>;
}
