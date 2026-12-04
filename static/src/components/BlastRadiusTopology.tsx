import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Gauge,
  GitBranch,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal
} from 'lucide-react';
import type {
  BlastRadiusNodeProjection,
  GameDayExperimentSnapshot,
  GameDayGateEvaluation,
  TeamworkBlastRadiusSimulation
} from '@engine/types';

interface BlastRadiusTopologyProps {
  experiment: GameDayExperimentSnapshot;
  evaluation: GameDayGateEvaluation;
  blastRadius: TeamworkBlastRadiusSimulation;
  onRemediateBudget: () => void;
  onTuneBlastRadius: (canaryPct: number, failoverVerified: boolean) => void;
  onAttachTripwire: () => void;
  onResolveIncident: (incidentKey?: string) => void;
  onVerifyRollback: () => void;
}

const FAULT_LABELS: Record<GameDayExperimentSnapshot['faultType'], string> = {
  AZ_BLACKHOLE: 'AZ Blackhole',
  LATENCY_INJECTION: 'Latency Injection',
  DB_REPLICA_FAILOVER: 'DB Replica Failover',
  CACHE_EVICTION_STORM: 'Cache Eviction Storm'
};

export const BlastRadiusTopology: React.FC<BlastRadiusTopologyProps> = ({
  experiment,
  evaluation,
  blastRadius,
  onRemediateBudget,
  onTuneBlastRadius,
  onAttachTripwire,
  onResolveIncident,
  onVerifyRollback
}) => {
  const [selectedServiceId, setSelectedServiceId] = useState<string>(experiment.targetServiceId);

  const upstreamNodes = useMemo(
    () => blastRadius.nodes.filter((n) => n.relation === 'UPSTREAM'),
    [blastRadius.nodes]
  );
  const targetNode = useMemo(
    () => blastRadius.nodes.find((n) => n.relation === 'TARGET') ?? blastRadius.nodes[0],
    [blastRadius.nodes]
  );
  const downstreamNodes = useMemo(
    () => blastRadius.nodes.filter((n) => n.relation === 'DOWNSTREAM'),
    [blastRadius.nodes]
  );

  const inspectedNode: BlastRadiusNodeProjection | undefined =
    blastRadius.nodes.find((n) => n.serviceId === selectedServiceId) ?? targetNode;

  const gateMap = useMemo(() => {
    const map = new Map(evaluation.gates.map((g) => [g.gateId, g]));
    return map;
  }, [evaluation.gates]);

  const budgetPass = gateMap.get('ERROR_BUDGET_RESERVE_GATE')?.status === 'PASS';
  const blastPass = gateMap.get('BLAST_RADIUS_TRAFFIC_GATE')?.status === 'PASS';
  const tripwirePass = gateMap.get('AUTO_ABORT_TRIPWIRE_GATE')?.status === 'PASS';
  const sevPass = gateMap.get('ACTIVE_INCIDENT_COLLISION_GATE')?.status === 'PASS';
  const rollbackPass = gateMap.get('ROLLBACK_STEADY_STATE_GATE')?.status === 'PASS';

  // Gauge calculations
  const budgetPctClamped = Math.max(0, Math.min(100, experiment.errorBudget.errorBudgetRemainingPct));
  const burnPctOfScale = Math.max(0, Math.min(100, (evaluation.effectiveBurnRate / 4.0) * 100));

  // SVG Layout geometry (760 x 248) with generous 88px downstream label channel
  const nodeW = 196;
  const nodeH = 66;
  const upstreamX = 16;
  const targetX = 264;
  const downstreamX = 548;
  const svgHeight = Math.max(236, downstreamNodes.length * (nodeH + 10) + 26);
  const targetY = Math.round(svgHeight / 2 - (nodeH + 12) / 2);

  const getColumnY = (index: number, total: number): number => {
    if (total <= 1) return Math.round(svgHeight / 2 - nodeH / 2);
    const totalSpan = total * nodeH + (total - 1) * 10;
    const startY = Math.max(24, Math.round((svgHeight - totalSpan) / 2) + 6);
    return startY + index * (nodeH + 10);
  };

  const edgeColor = (node: BlastRadiusNodeProjection): string => {
    if (node.hasBlockingSev) return '#DC2626';
    if (!blastPass) return '#DC2626';
    return '#047857';
  };

  const firstBlockingInc = evaluation.blockingIncidents[0]?.incident;

  return (
    <section className="panel" aria-label="Blast-Radius Topology and Error-Budget Telemetry">
      <div className="panel-header">
        <div className="panel-title-group">
          <h2 className="panel-title">Teamwork Graph blast-radius topology and SLO burn gauge</h2>
          <p className="panel-caption">
            Fault mode: {FAULT_LABELS[experiment.faultType]} in {experiment.regionZone} ·{' '}
            {blastRadius.impactedSquadsCount} linked Jira squads ·{' '}
            {blastRadius.totalProjectedAffectedRps.toLocaleString('en-US')} total impacted RPS
          </p>
        </div>

        <div className="canary-switcher" role="group" aria-label="Canary traffic slice">
          {[5, 10, 35].map((pct) => (
            <button
              key={pct}
              type="button"
              className={`canary-chip ${experiment.canaryTrafficPct === pct ? 'active' : ''}`}
              onClick={() => onTuneBlastRadius(pct, pct <= 10 ? true : experiment.regionalFailoverVerified)}
              data-testid={`canary-pct-${pct}`}
            >
              {pct}% canary
            </button>
          ))}
        </div>
      </div>

      <div className="panel-body">
        {/* Top Instrument Strip: 30-Day Error Budget & Multi-Window Burn Gauge */}
        <div className="budget-gauge-row">
          <div className="gauge-box">
            <div className="gauge-header">
              <span className="gauge-label">
                30d error budget ({experiment.errorBudget.sloTargetPct}% SLO)
              </span>
              <span
                className="gauge-figure"
                style={{ color: budgetPctClamped < 25 ? '#DC2626' : '#047857' }}
              >
                {experiment.errorBudget.errorBudgetRemainingPct.toFixed(1)}% ({evaluation.errorBudgetRemainingMinutes}m /{' '}
                {evaluation.errorBudgetTotalMinutes30d}m)
              </span>
            </div>
            <div className="gauge-track" aria-label="Error budget remaining bar">
              <div
                className="gauge-fill"
                style={{
                  width: `${budgetPctClamped}%`,
                  backgroundColor: budgetPctClamped < 25 ? '#DC2626' : '#047857'
                }}
              />
              <div
                className="gauge-threshold-mark"
                style={{ left: '25%' }}
                title="25% minimum GameDay safety reserve"
              />
            </div>
            <div className="gauge-foot mono">
              <span>0% exhausted</span>
              <span>25% policy floor</span>
              <span>100% full</span>
            </div>
          </div>

          <div className="gauge-box">
            <div className="gauge-header">
              <span className="gauge-label">Burn rate (1h / 6h)</span>
              <span
                className="gauge-figure"
                style={{ color: evaluation.effectiveBurnRate > 2.0 ? '#DC2626' : '#047857' }}
              >
                {experiment.errorBudget.burnRate1h.toFixed(1)}x / {experiment.errorBudget.burnRate6h.toFixed(1)}x
              </span>
            </div>
            <div className="gauge-track" aria-label="Burn rate gauge">
              <div
                className="gauge-fill"
                style={{
                  width: `${burnPctOfScale}%`,
                  backgroundColor: evaluation.effectiveBurnRate > 2.0 ? '#DC2626' : '#1D4ED8'
                }}
              />
              <div
                className="gauge-threshold-mark"
                style={{ left: '50%' }}
                title="2.0x maximum burn rate ceiling"
              />
            </div>
            <div className="gauge-foot mono">
              <span>0.0x nominal</span>
              <span>2.0x ceiling</span>
              <span>4.0x fast-burn</span>
            </div>
          </div>
        </div>

        {/* Interactive SVG Topology Diagram */}
        <div className="topology-frame">
          <svg
            className="topology-svg"
            viewBox={`0 0 760 ${svgHeight}`}
            role="img"
            aria-label={`Teamwork Graph fault-injection topology for ${experiment.targetServiceName}`}
          >
            <defs>
              <pattern id="sre-grid" width="20" height="20" patternUnits="userSpaceOnUse">
                <path d="M 20 0 L 0 0 0 20" fill="none" stroke="rgba(17,24,39,0.045)" strokeWidth="1" />
              </pattern>
              <marker
                id="arrow-safe"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto"
              >
                <path d="M 0 1 L 8 5 L 0 9 z" fill="#047857" />
              </marker>
              <marker
                id="arrow-danger"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto"
              >
                <path d="M 0 1 L 8 5 L 0 9 z" fill="#DC2626" />
              </marker>
              <marker
                id="arrow-neutral"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto"
              >
                <path d="M 0 1 L 8 5 L 0 9 z" fill="#6B7280" />
              </marker>
            </defs>

            <rect x="0" y="0" width="760" height={svgHeight} rx="8" fill="url(#sre-grid)" />

            {/* Column Headers */}
            <text x={upstreamX} y="16" fontSize="11" fontWeight="500" fill="#6B7280">
              Upstream ingress
            </text>
            <text x={targetX} y="16" fontSize="11" fontWeight="500" fill="#1D4ED8">
              Fault injection target ({experiment.canaryTrafficPct}% slice)
            </text>
            <text x={downstreamX} y="16" fontSize="11" fontWeight="500" fill="#6B7280">
              Downstream Teamwork Graph
            </text>

            {/* Edges: Upstream -> Target */}
            {upstreamNodes.map((uNode, idx) => {
              const uy = getColumnY(idx, upstreamNodes.length) + nodeH / 2;
              const ty = targetY + (nodeH + 12) / 2;
              return (
                <path
                  key={`edge-up-${uNode.serviceId}`}
                  d={`M ${upstreamX + nodeW} ${uy} C ${upstreamX + nodeW + 24} ${uy}, ${targetX - 24} ${ty}, ${targetX - 4} ${ty}`}
                  fill="none"
                  stroke="#9CA3AF"
                  strokeWidth="1.75"
                  strokeDasharray="4 3"
                  markerEnd="url(#arrow-neutral)"
                />
              );
            })}

            {/* Edges: Target -> Downstream */}
            {downstreamNodes.map((dNode, idx) => {
              const ty = targetY + (nodeH + 12) / 2;
              const dy = getColumnY(idx, downstreamNodes.length) + nodeH / 2;
              const color = edgeColor(dNode);
              const isDanger = color === '#DC2626';
              const midX = Math.round((targetX + nodeW + downstreamX) / 2);
              const labelY = idx === 0 ? Math.round((ty + dy) / 2) - 10 : idx === downstreamNodes.length - 1 ? Math.round((ty + dy) / 2) + 14 : Math.round((ty + dy) / 2) - 6;
              return (
                <g key={`edge-down-${dNode.serviceId}`}>
                  <path
                    d={`M ${targetX + nodeW} ${ty} C ${targetX + nodeW + 32} ${ty}, ${downstreamX - 32} ${dy}, ${downstreamX - 4} ${dy}`}
                    fill="none"
                    stroke={color}
                    strokeWidth={isDanger ? 2.25 : 1.75}
                    markerEnd={isDanger ? 'url(#arrow-danger)' : 'url(#arrow-safe)'}
                  />
                  <text
                    x={midX}
                    y={labelY}
                    textAnchor="middle"
                    fontSize="10"
                    fontFamily="IBM Plex Mono, monospace"
                    fill={color}
                    style={{ paintOrder: 'stroke', stroke: '#F8F9FB', strokeWidth: 4 }}
                  >
                    {dNode.projectedImpactedRps.toLocaleString('en-US')} rps
                  </text>
                </g>
              );
            })}

            {/* Upstream Nodes */}
            {upstreamNodes.map((node, idx) => {
              const y = getColumnY(idx, upstreamNodes.length);
              const isSelected = inspectedNode?.serviceId === node.serviceId;
              return (
                <g
                  key={node.serviceId}
                  className="topology-node-group"
                  transform={`translate(${upstreamX}, ${y})`}
                  onClick={() => setSelectedServiceId(node.serviceId)}
                >
                  <rect
                    width={nodeW}
                    height={nodeH}
                    rx="10"
                    fill="#FFFFFF"
                    stroke={isSelected ? '#1D4ED8' : 'rgba(17,24,39,0.14)'}
                    strokeWidth={isSelected ? 2 : 1}
                  />
                  <text x="12" y="21" fontSize="12" fontWeight="600" fill="#111827">
                    {node.serviceName}
                  </text>
                  <text x="12" y="37" fontSize="11" fill="#6B7280">
                    {node.owningSquad}
                  </text>
                  <text
                    x="12"
                    y="56"
                    fontSize="11"
                    fontFamily="IBM Plex Mono, monospace"
                    fill="#4B5563"
                  >
                    {node.tier} · {node.baselineRps.toLocaleString('en-US')} rps
                  </text>
                </g>
              );
            })}

            {/* Target Fault Injection Node */}
            {targetNode && (
              <g
                className="topology-node-group"
                transform={`translate(${targetX}, ${targetY})`}
                onClick={() => setSelectedServiceId(targetNode.serviceId)}
              >
                <rect
                  width={nodeW}
                  height={nodeH + 12}
                  rx="10"
                  fill={blastPass ? '#ECFDF5' : '#FEF2F2'}
                  stroke={blastPass ? '#047857' : '#DC2626'}
                  strokeWidth="2"
                />
                <rect
                  x="12"
                  y="9"
                  width="62"
                  height="17"
                  rx="4"
                  fill={blastPass ? '#047857' : '#DC2626'}
                />
                <text
                  x="43"
                  y="21"
                  textAnchor="middle"
                  fontSize="10"
                  fontFamily="IBM Plex Mono, monospace"
                  fontWeight="500"
                  fill="#FFFFFF"
                >
                  {experiment.canaryTrafficPct}% SLICE
                </text>
                <text
                  x="81"
                  y="21"
                  fontSize="10"
                  fontFamily="IBM Plex Mono, monospace"
                  fill="#4B5563"
                >
                  {targetNode.tier} · {experiment.regionalFailoverVerified ? 'AZ OK' : 'NO FAILOVER'}
                </text>
                <text x="12" y="42" fontSize="12.5" fontWeight="600" fill="#111827">
                  {targetNode.serviceName}
                </text>
                <text x="12" y="56" fontSize="11" fill="#4B5563">
                  {targetNode.owningSquad}
                </text>
                <text
                  x="12"
                  y="71"
                  fontSize="10.5"
                  fontFamily="IBM Plex Mono, monospace"
                  fill={blastPass ? '#047857' : '#DC2626'}
                >
                  {targetNode.projectedImpactedRps.toLocaleString('en-US')} rps · p99 {targetNode.projectedP99Ms}ms
                </text>
              </g>
            )}

            {/* Downstream Nodes */}
            {downstreamNodes.map((node, idx) => {
              const y = getColumnY(idx, downstreamNodes.length);
              const isSelected = inspectedNode?.serviceId === node.serviceId;
              const hasSev = node.hasBlockingSev;
              const sevInc = node.openBlockingIncidents[0];
              return (
                <g
                  key={node.serviceId}
                  className="topology-node-group"
                  transform={`translate(${downstreamX}, ${y})`}
                  onClick={() => setSelectedServiceId(node.serviceId)}
                >
                  <rect
                    width={nodeW}
                    height={nodeH}
                    rx="10"
                    fill={hasSev ? '#FEF2F2' : '#FFFFFF'}
                    stroke={hasSev ? '#DC2626' : isSelected ? '#1D4ED8' : 'rgba(17,24,39,0.14)'}
                    strokeWidth={hasSev || isSelected ? 2 : 1}
                  />
                  <text x="11" y="19" fontSize="11.5" fontWeight="600" fill="#111827">
                    {node.serviceName}
                  </text>
                  <text x="11" y="34" fontSize="10.5" fill="#6B7280">
                    {node.owningSquad} ({node.jiraProjectKey})
                  </text>
                  <text
                    x="11"
                    y="54"
                    fontSize="10"
                    fontFamily="IBM Plex Mono, monospace"
                    fill={hasSev ? '#DC2626' : '#4B5563'}
                  >
                    {node.tier} · {node.projectedP99Ms}ms
                  </text>
                  {sevInc && (
                    <g transform="translate(105, 42)">
                      <rect width="82" height="17" rx="4" fill="#DC2626" />
                      <text
                        x="41"
                        y="12"
                        textAnchor="middle"
                        fontSize="9"
                        fontFamily="IBM Plex Mono, monospace"
                        fontWeight="500"
                        fill="#FFFFFF"
                      >
                        {sevInc.severity} {sevInc.issueKey}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </svg>
        </div>

        {/* Selected Node Teamwork Graph Details */}
        {inspectedNode && (
          <div className="node-inspector">
            <div className="node-inspector-left">
              <div className="node-inspector-title">
                {inspectedNode.serviceName} · <span className="mono">{inspectedNode.serviceUrn}</span>
              </div>
              <div className="node-inspector-meta">
                <span>Squad: {inspectedNode.owningSquad}</span>
                <span className="mono">{inspectedNode.teamUrn}</span>
                <span className="mono">
                  Projected impact: {inspectedNode.projectedImpactedRps.toLocaleString('en-US')} rps · p99 {inspectedNode.projectedP99Ms} ms
                </span>
              </div>
            </div>
            {inspectedNode.openBlockingIncidents.length > 0 ? (
              <span className="gate-status-label gate-fail">
                {inspectedNode.openBlockingIncidents[0].severity} {inspectedNode.openBlockingIncidents[0].issueKey} open
              </span>
            ) : (
              <span className="gate-status-label gate-pass">No blocking SEV</span>
            )}
          </div>
        )}

        {/* 1-Click Deterministic Remediation Controls */}
        <div className="remediation-dock">
          <div className="remediation-header">
            <span className="panel-caption">
              Deterministic pre-flight remediations (each step appends a SHA-256 ledger event)
            </span>
            <span className="mono" style={{ fontSize: '12px', color: '#4B5563' }}>
              {evaluation.passedTechnicalGates}/5 technical gates passing
            </span>
          </div>

          <div className="remediation-actions">
            <button
              type="button"
              className={`remediation-btn ${budgetPass ? 'resolved' : 'actionable'}`}
              disabled={budgetPass}
              onClick={onRemediateBudget}
              data-testid="remediate-budget-btn"
            >
              {budgetPass ? <CheckCircle2 size={15} strokeWidth={1.6} /> : <Gauge size={15} strokeWidth={1.6} />}
              {budgetPass ? 'Error budget healthy (68%+)' : 'Shift to healthy SLO window'}
            </button>

            <button
              type="button"
              className={`remediation-btn ${blastPass ? 'resolved' : 'actionable'}`}
              disabled={blastPass}
              onClick={() => onTuneBlastRadius(blastRadius.recommendedCanaryPct, true)}
              data-testid="remediate-blast-btn"
            >
              {blastPass ? (
                <CheckCircle2 size={15} strokeWidth={1.6} />
              ) : (
                <SlidersHorizontal size={15} strokeWidth={1.6} />
              )}
              {blastPass
                ? `Canary capped (${experiment.canaryTrafficPct}% · AZ OK)`
                : `Tune canary ${experiment.canaryTrafficPct}% -> ${blastRadius.recommendedCanaryPct}% + AZ failover`}
            </button>

            <button
              type="button"
              className={`remediation-btn ${tripwirePass ? 'resolved' : 'actionable'}`}
              disabled={tripwirePass}
              onClick={onAttachTripwire}
              data-testid="remediate-tripwire-btn"
            >
              {tripwirePass ? (
                <CheckCircle2 size={15} strokeWidth={1.6} />
              ) : (
                <ShieldAlert size={15} strokeWidth={1.6} />
              )}
              {tripwirePass ? 'Auto-abort tripwire armed' : 'Arm auto-abort SLO tripwire'}
            </button>

            <button
              type="button"
              className={`remediation-btn ${sevPass ? 'resolved' : 'actionable'}`}
              disabled={sevPass}
              onClick={() => onResolveIncident(firstBlockingInc?.issueKey)}
              data-testid="remediate-sev-btn"
            >
              {sevPass ? (
                <CheckCircle2 size={15} strokeWidth={1.6} />
              ) : (
                <AlertTriangle size={15} strokeWidth={1.6} />
              )}
              {sevPass
                ? '0 open SEV-1/2 collisions'
                : `Verify ${firstBlockingInc?.issueKey ?? 'SEV'} resolved`}
            </button>

            <button
              type="button"
              className={`remediation-btn ${rollbackPass ? 'resolved' : 'actionable'}`}
              disabled={rollbackPass}
              onClick={onVerifyRollback}
              data-testid="remediate-rollback-btn"
            >
              {rollbackPass ? (
                <ShieldCheck size={15} strokeWidth={1.6} />
              ) : (
                <RotateCcw size={15} strokeWidth={1.6} />
              )}
              {rollbackPass
                ? `Kill-switch verified (${experiment.rollback.rollbackRecoverySeconds}s)`
                : 'Run kill-switch drill (12s < 30s)'}
            </button>
          </div>
        </div>

        {/* Kill-Switch Command & Confluence Runbook Link */}
        <div className="runbook-strip">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '12px', fontWeight: 500, color: '#4B5563', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <GitBranch size={14} strokeWidth={1.6} />
              Confluence SOP: {experiment.runbookPageId} — {experiment.runbookTitle}
            </span>
            <span className="mono" style={{ fontSize: '11px', color: '#6B7280' }}>
              {experiment.runbookUrn}
            </span>
          </div>
          <div className="code-line">$ {experiment.rollback.killSwitchCommand}</div>
        </div>
      </div>
    </section>
  );
};
