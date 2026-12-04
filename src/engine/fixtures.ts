import type { ApproverProfile, GameDayExperimentSnapshot } from './types';

export const APPROVER_DIRECTORY: ApproverProfile[] = [
  {
    accountId: 'acct-sre-elena',
    displayName: 'Elena Rostova',
    role: 'SRE_LEAD',
    squad: 'Core Reliability SRE',
    teamUrn: 'tg:team:atlassian:core-reliability-sre',
    onCallBadge: 'Primary SRE Commander'
  },
  {
    accountId: 'acct-sre-david',
    displayName: 'David Okafor',
    role: 'SRE_LEAD',
    squad: 'Traffic & Mesh SRE',
    teamUrn: 'tg:team:atlassian:traffic-mesh-sre',
    onCallBadge: 'Principal Chaos Lead'
  },
  {
    accountId: 'acct-owner-kenji',
    displayName: 'Kenji Takahashi',
    role: 'SERVICE_OWNER',
    squad: 'Payments Core Platform',
    teamUrn: 'tg:team:atlassian:payments-core-platform',
    onCallBadge: 'Payments VP Eng'
  },
  {
    accountId: 'acct-owner-priya',
    displayName: 'Priya Subramanian',
    role: 'SERVICE_OWNER',
    squad: 'Checkout & Orders Platform',
    teamUrn: 'tg:team:atlassian:checkout-orders-platform',
    onCallBadge: 'Orders Service Owner'
  }
];

const SEED_EXPERIMENTS: GameDayExperimentSnapshot[] = [
  {
    experimentId: 'EXP-AZB-412',
    jiraIssueKey: 'CHAOS-412',
    jiraIssueUrn: 'tg:issue:jira:CHAOS-412',
    title: 'Payments Ledger AZ-1a Blackhole Failover Drill',
    environment: 'prod-us-east',
    regionZone: 'us-east-1a',
    scheduledWindowUtc: '2026-12-08 14:00–14:15 UTC',
    authorId: 'acct-author-devika',
    authorName: 'Devika Nair',
    authorRole: 'Staff Chaos Engineer',
    faultType: 'AZ_BLACKHOLE',
    faultParameterLabel: 'Drop 100% egress in us-east-1a across 35% prod canary',
    targetServiceId: 'payments-ledger-api',
    targetServiceName: 'Payments Ledger API',
    targetServiceTier: 'Tier-0',
    canaryTrafficPct: 35,
    regionalFailoverVerified: false,
    runbookPageId: 'CONF-4091',
    runbookTitle: 'Payments AZ-Blackhole Emergency Drain SOP',
    runbookUrn: 'tg:page:confluence:CONF-4091',
    errorBudget: {
      sloTargetPct: 99.95,
      windowDays: 30,
      errorBudgetRemainingPct: 14.2,
      burnRate1h: 3.4,
      burnRate6h: 2.3,
      monitoringSource: 'Prometheus SLO / Datadog Multi-Window'
    },
    tripwire: {
      autoAbortEnabled: false,
      p99LatencyCeilingMs: 680,
      maxAllowedP99Ms: 450,
      errorRate5xxCapPct: 2.5,
      maxDurationMinutes: 25,
      tripwireEngine: 'AWS FIS CloudWatch Alarm'
    },
    rollback: {
      steadyStateHypothesis: 'Checkout p99 <= 240 ms and ledger 5xx <= 0.12% over 15m baseline',
      steadyStateBaselineVerified: true,
      killSwitchCommand: 'fis stop-experiment --id exp-azb-412 --force-drain-az us-east-1a',
      killSwitchTested: false,
      rollbackRecoverySeconds: 48,
      lastDrillIso: null
    },
    topology: [
      {
        serviceId: 'edge-api-gateway',
        serviceName: 'Edge API Gateway',
        serviceUrn: 'tg:service:edge-api-gateway',
        tier: 'Tier-0',
        relation: 'UPSTREAM',
        owningSquad: 'Edge Routing SRE',
        teamUrn: 'tg:team:atlassian:edge-routing-sre',
        jiraProjectKey: 'EDGE',
        baselineRps: 24500,
        trafficShareMultiplier: 0.58,
        p99BaselineMs: 42,
        activeIncidents: []
      },
      {
        serviceId: 'payments-ledger-api',
        serviceName: 'Payments Ledger API',
        serviceUrn: 'tg:service:payments-ledger-api',
        tier: 'Tier-0',
        relation: 'TARGET',
        owningSquad: 'Payments Core Platform',
        teamUrn: 'tg:team:atlassian:payments-core-platform',
        jiraProjectKey: 'PAY',
        baselineRps: 14200,
        trafficShareMultiplier: 1.0,
        p99BaselineMs: 168,
        activeIncidents: []
      },
      {
        serviceId: 'checkout-orchestrator',
        serviceName: 'Checkout Orchestrator',
        serviceUrn: 'tg:service:checkout-orchestrator',
        tier: 'Tier-0',
        relation: 'DOWNSTREAM',
        owningSquad: 'Checkout Platform Squad',
        teamUrn: 'tg:team:atlassian:checkout-platform',
        jiraProjectKey: 'CHK',
        baselineRps: 11800,
        trafficShareMultiplier: 0.83,
        p99BaselineMs: 215,
        activeIncidents: [
          {
            issueKey: 'INC-8841',
            incidentUrn: 'tg:issue:jira:INC-8841',
            severity: 'SEV-1',
            status: 'OPEN',
            summary: 'Settlement webhook retry storm elevating checkout 5xx in us-east-1a',
            openedAtIso: '2026-12-04T06:18:00Z',
            commanderName: 'Amira Hassan'
          }
        ]
      },
      {
        serviceId: 'fraud-scoring-svc',
        serviceName: 'Fraud Scoring Service',
        serviceUrn: 'tg:service:fraud-scoring-svc',
        tier: 'Tier-1',
        relation: 'DOWNSTREAM',
        owningSquad: 'Risk & Trust Eng',
        teamUrn: 'tg:team:atlassian:risk-trust-eng',
        jiraProjectKey: 'RISK',
        baselineRps: 9400,
        trafficShareMultiplier: 0.66,
        p99BaselineMs: 132,
        activeIncidents: []
      },
      {
        serviceId: 'merchant-webhook-relay',
        serviceName: 'Merchant Webhook Relay',
        serviceUrn: 'tg:service:merchant-webhook-relay',
        tier: 'Tier-1',
        relation: 'DOWNSTREAM',
        owningSquad: 'Partner Integrations',
        teamUrn: 'tg:team:atlassian:partner-integrations',
        jiraProjectKey: 'PART',
        baselineRps: 4900,
        trafficShareMultiplier: 0.35,
        p99BaselineMs: 190,
        activeIncidents: [
          {
            issueKey: 'INC-8799',
            incidentUrn: 'tg:issue:jira:INC-8799',
            severity: 'SEV-3',
            status: 'OPEN',
            summary: 'Non-critical partner sandbox callback queue backlog (advisory)',
            openedAtIso: '2026-12-03T19:40:00Z',
            commanderName: 'Samir Patel'
          }
        ]
      }
    ],
    dualQuorum: null
  },
  {
    experimentId: 'EXP-LAT-419',
    jiraIssueKey: 'CHAOS-419',
    jiraIssueUrn: 'tg:issue:jira:CHAOS-419',
    title: 'Search Ranker v3 Tail-Latency Injection (+380 ms)',
    environment: 'prod-eu-central',
    regionZone: 'eu-central-1b',
    scheduledWindowUtc: '2026-12-08 16:30–16:42 UTC',
    authorId: 'acct-author-tomasz',
    authorName: 'Tomasz Kowalski',
    authorRole: 'Senior Site Reliability Engineer',
    faultType: 'LATENCY_INJECTION',
    faultParameterLabel: 'Inject +380 ms TCP delay on 8% canary shard',
    targetServiceId: 'search-ranker-v3',
    targetServiceName: 'Search Ranker v3',
    targetServiceTier: 'Tier-1',
    canaryTrafficPct: 8,
    regionalFailoverVerified: true,
    runbookPageId: 'CONF-4118',
    runbookTitle: 'Search Ranker Latency Fallback & Circuit-Breaker Playbook',
    runbookUrn: 'tg:page:confluence:CONF-4118',
    errorBudget: {
      sloTargetPct: 99.9,
      windowDays: 30,
      errorBudgetRemainingPct: 64.5,
      burnRate1h: 0.9,
      burnRate6h: 0.8,
      monitoringSource: 'Prometheus SLO / OpenTelemetry'
    },
    tripwire: {
      autoAbortEnabled: true,
      p99LatencyCeilingMs: 620,
      maxAllowedP99Ms: 800,
      errorRate5xxCapPct: 0.8,
      maxDurationMinutes: 12,
      tripwireEngine: 'LitmusChaos Probe Controller'
    },
    rollback: {
      steadyStateHypothesis: 'Catalog query p99 <= 290 ms and 5xx <= 0.25% over 15m baseline',
      steadyStateBaselineVerified: true,
      killSwitchCommand: 'kubectl -n search delete chaosengine ranker-lat-419 --grace-period=0',
      killSwitchTested: true,
      rollbackRecoverySeconds: 14,
      lastDrillIso: '2026-12-04T04:10:00Z'
    },
    topology: [
      {
        serviceId: 'storefront-bff',
        serviceName: 'Storefront BFF',
        serviceUrn: 'tg:service:storefront-bff',
        tier: 'Tier-1',
        relation: 'UPSTREAM',
        owningSquad: 'Web Experience Squad',
        teamUrn: 'tg:team:atlassian:web-experience',
        jiraProjectKey: 'WEB',
        baselineRps: 15600,
        trafficShareMultiplier: 0.55,
        p99BaselineMs: 110,
        activeIncidents: []
      },
      {
        serviceId: 'search-ranker-v3',
        serviceName: 'Search Ranker v3',
        serviceUrn: 'tg:service:search-ranker-v3',
        tier: 'Tier-1',
        relation: 'TARGET',
        owningSquad: 'Discovery & Relevance',
        teamUrn: 'tg:team:atlassian:discovery-relevance',
        jiraProjectKey: 'SRCH',
        baselineRps: 8600,
        trafficShareMultiplier: 1.0,
        p99BaselineMs: 195,
        activeIncidents: []
      },
      {
        serviceId: 'catalog-personalizer',
        serviceName: 'Catalog Personalizer',
        serviceUrn: 'tg:service:catalog-personalizer',
        tier: 'Tier-2',
        relation: 'DOWNSTREAM',
        owningSquad: 'Personalization ML',
        teamUrn: 'tg:team:atlassian:personalization-ml',
        jiraProjectKey: 'REC',
        baselineRps: 5200,
        trafficShareMultiplier: 0.61,
        p99BaselineMs: 148,
        activeIncidents: []
      },
      {
        serviceId: 'telemetry-clickstream',
        serviceName: 'Telemetry Clickstream',
        serviceUrn: 'tg:service:telemetry-clickstream',
        tier: 'Tier-2',
        relation: 'DOWNSTREAM',
        owningSquad: 'Data Ingestion Squad',
        teamUrn: 'tg:team:atlassian:data-ingestion',
        jiraProjectKey: 'DATA',
        baselineRps: 7100,
        trafficShareMultiplier: 0.82,
        p99BaselineMs: 88,
        activeIncidents: []
      }
    ],
    dualQuorum: null
  },
  {
    experimentId: 'EXP-DBR-425',
    jiraIssueKey: 'CHAOS-425',
    jiraIssueUrn: 'tg:issue:jira:CHAOS-425',
    title: 'Orders Postgres Read-Replica Controlled Promotion',
    environment: 'prod-us-west',
    regionZone: 'us-west-2b',
    scheduledWindowUtc: '2026-12-09 15:00–15:10 UTC',
    authorId: 'acct-author-hannah',
    authorName: 'Hannah Lindholm',
    authorRole: 'Database Reliability Engineer',
    faultType: 'DB_REPLICA_FAILOVER',
    faultParameterLabel: 'Force Patroni read-replica cutover on 6% read traffic',
    targetServiceId: 'orders-pg-primary',
    targetServiceName: 'Orders Postgres Cluster',
    targetServiceTier: 'Tier-0',
    canaryTrafficPct: 6,
    regionalFailoverVerified: true,
    runbookPageId: 'CONF-4140',
    runbookTitle: 'Orders Postgres Patroni Failover & WAL Drain SOP',
    runbookUrn: 'tg:page:confluence:CONF-4140',
    errorBudget: {
      sloTargetPct: 99.95,
      windowDays: 30,
      errorBudgetRemainingPct: 58.0,
      burnRate1h: 1.1,
      burnRate6h: 0.9,
      monitoringSource: 'Prometheus SLO / PgBouncer Exporter'
    },
    tripwire: {
      autoAbortEnabled: true,
      p99LatencyCeilingMs: 390,
      maxAllowedP99Ms: 450,
      errorRate5xxCapPct: 0.6,
      maxDurationMinutes: 10,
      tripwireEngine: 'Gremlin Auto-Halt Health Check'
    },
    rollback: {
      steadyStateHypothesis: 'Order commit p99 <= 190 ms and replication lag <= 1.2s',
      steadyStateBaselineVerified: true,
      killSwitchCommand: 'patronictl -c /etc/patroni.yml switchover --force --candidate pg-west-2a',
      killSwitchTested: false,
      rollbackRecoverySeconds: 42,
      lastDrillIso: null
    },
    topology: [
      {
        serviceId: 'orders-write-api',
        serviceName: 'Orders Write API',
        serviceUrn: 'tg:service:orders-write-api',
        tier: 'Tier-0',
        relation: 'UPSTREAM',
        owningSquad: 'Checkout & Orders Platform',
        teamUrn: 'tg:team:atlassian:checkout-orders-platform',
        jiraProjectKey: 'ORD',
        baselineRps: 11200,
        trafficShareMultiplier: 0.88,
        p99BaselineMs: 124,
        activeIncidents: []
      },
      {
        serviceId: 'orders-pg-primary',
        serviceName: 'Orders Postgres Cluster',
        serviceUrn: 'tg:service:orders-pg-primary',
        tier: 'Tier-0',
        relation: 'TARGET',
        owningSquad: 'Database Reliability SRE',
        teamUrn: 'tg:team:atlassian:db-reliability-sre',
        jiraProjectKey: 'DBRE',
        baselineRps: 9800,
        trafficShareMultiplier: 1.0,
        p99BaselineMs: 96,
        activeIncidents: []
      },
      {
        serviceId: 'inventory-reservation-svc',
        serviceName: 'Inventory Reservation Service',
        serviceUrn: 'tg:service:inventory-reservation-svc',
        tier: 'Tier-0',
        relation: 'DOWNSTREAM',
        owningSquad: 'Fulfillment Inventory Squad',
        teamUrn: 'tg:team:atlassian:fulfillment-inventory',
        jiraProjectKey: 'INV',
        baselineRps: 7400,
        trafficShareMultiplier: 0.76,
        p99BaselineMs: 184,
        activeIncidents: [
          {
            issueKey: 'INC-8854',
            incidentUrn: 'tg:issue:jira:INC-8854',
            severity: 'SEV-2',
            status: 'OPEN',
            summary: 'Read-replica WAL replay lag above 9s on us-west-2b inventory shard',
            openedAtIso: '2026-12-04T05:45:00Z',
            commanderName: 'Mateo Silva'
          }
        ]
      },
      {
        serviceId: 'shipment-dispatch-worker',
        serviceName: 'Shipment Dispatch Worker',
        serviceUrn: 'tg:service:shipment-dispatch-worker',
        tier: 'Tier-1',
        relation: 'DOWNSTREAM',
        owningSquad: 'Logistics Dispatch Squad',
        teamUrn: 'tg:team:atlassian:logistics-dispatch',
        jiraProjectKey: 'LOG',
        baselineRps: 3800,
        trafficShareMultiplier: 0.39,
        p99BaselineMs: 210,
        activeIncidents: []
      }
    ],
    dualQuorum: null
  },
  {
    experimentId: 'EXP-CEV-407',
    jiraIssueKey: 'CHAOS-407',
    jiraIssueUrn: 'tg:issue:jira:CHAOS-407',
    title: 'Session Redis Shard Cache Eviction Storm (5% Canary)',
    environment: 'prod-ap-southeast',
    regionZone: 'ap-southeast-1a',
    scheduledWindowUtc: '2026-12-06 09:00–09:10 UTC',
    authorId: 'acct-author-marcus',
    authorName: 'Marcus Chen',
    authorRole: 'Principal SRE',
    faultType: 'CACHE_EVICTION_STORM',
    faultParameterLabel: 'Evict 40% cold keys on 5% canary session pool',
    targetServiceId: 'session-redis-cluster',
    targetServiceName: 'Session Redis Cluster',
    targetServiceTier: 'Tier-1',
    canaryTrafficPct: 5,
    regionalFailoverVerified: true,
    runbookPageId: 'CONF-4022',
    runbookTitle: 'Session Redis Cache Warmup & Rate-Limit Runbook',
    runbookUrn: 'tg:page:confluence:CONF-4022',
    errorBudget: {
      sloTargetPct: 99.9,
      windowDays: 30,
      errorBudgetRemainingPct: 82.6,
      burnRate1h: 0.5,
      burnRate6h: 0.6,
      monitoringSource: 'Prometheus SLO / Redis Exporter'
    },
    tripwire: {
      autoAbortEnabled: true,
      p99LatencyCeilingMs: 360,
      maxAllowedP99Ms: 800,
      errorRate5xxCapPct: 0.5,
      maxDurationMinutes: 10,
      tripwireEngine: 'Chaos Mesh HTTP/Redis Abort Probe'
    },
    rollback: {
      steadyStateHypothesis: 'Session lookup p99 <= 45 ms and auth fallback 5xx <= 0.10%',
      steadyStateBaselineVerified: true,
      killSwitchCommand: 'chaosctl abort session-evict-407 --restore-warm-pool',
      killSwitchTested: true,
      rollbackRecoverySeconds: 11,
      lastDrillIso: '2026-12-04T02:15:00Z'
    },
    topology: [
      {
        serviceId: 'identity-token-issuer',
        serviceName: 'Identity Token Issuer',
        serviceUrn: 'tg:service:identity-token-issuer',
        tier: 'Tier-1',
        relation: 'UPSTREAM',
        owningSquad: 'Identity Access Squad',
        teamUrn: 'tg:team:atlassian:identity-access',
        jiraProjectKey: 'IAM',
        baselineRps: 28000,
        trafficShareMultiplier: 0.8,
        p99BaselineMs: 36,
        activeIncidents: []
      },
      {
        serviceId: 'session-redis-cluster',
        serviceName: 'Session Redis Cluster',
        serviceUrn: 'tg:service:session-redis-cluster',
        tier: 'Tier-1',
        relation: 'TARGET',
        owningSquad: 'Caching & Edge Data',
        teamUrn: 'tg:team:atlassian:caching-edge-data',
        jiraProjectKey: 'CACHE',
        baselineRps: 22400,
        trafficShareMultiplier: 1.0,
        p99BaselineMs: 18,
        activeIncidents: []
      },
      {
        serviceId: 'account-profile-svc',
        serviceName: 'Account Profile Service',
        serviceUrn: 'tg:service:account-profile-svc',
        tier: 'Tier-1',
        relation: 'DOWNSTREAM',
        owningSquad: 'Customer Core Squad',
        teamUrn: 'tg:team:atlassian:customer-core',
        jiraProjectKey: 'ACCT',
        baselineRps: 12100,
        trafficShareMultiplier: 0.54,
        p99BaselineMs: 74,
        activeIncidents: []
      }
    ],
    dualQuorum: {
      sreLeadId: 'acct-sre-elena',
      sreLeadName: 'Elena Rostova',
      serviceOwnerId: 'acct-owner-kenji',
      serviceOwnerName: 'Kenji Takahashi',
      clearanceRemarks: 'Verified 11s kill-switch drill and warm pool standby capacity in ap-southeast-1a.',
      approvedAtIso: '2026-12-04T03:30:00Z',
      receiptHash: ''
    }
  }
];

export function cloneExperiments(): GameDayExperimentSnapshot[] {
  return JSON.parse(JSON.stringify(SEED_EXPERIMENTS)) as GameDayExperimentSnapshot[];
}

export function findExperimentByKeyOrId(
  experiments: GameDayExperimentSnapshot[],
  keyOrId?: string | null
): GameDayExperimentSnapshot {
  if (keyOrId && keyOrId.trim().length > 0) {
    const normalized = keyOrId.trim().toUpperCase();
    const match = experiments.find(
      (exp) =>
        exp.jiraIssueKey.toUpperCase() === normalized ||
        exp.experimentId.toUpperCase() === normalized ||
        exp.targetServiceId.toUpperCase() === normalized
    );
    if (match) return match;
  }
  return experiments[0];
}
