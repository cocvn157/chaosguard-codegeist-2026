import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  CheckCircle2,
  Clock,
  Copy,
  FileText,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Unlock,
  XCircle
} from 'lucide-react';
import type { GateStatus, OverallVerdict, WorkspaceState } from '@engine/types';
import {
  applyBlastRadiusTuning,
  applyErrorBudgetRemediation,
  applyIncidentResolution,
  applyRollbackVerification,
  applyTripwireAttachment,
  fetchWorkspaceState,
  generateExportPacket,
  invokeMcpJsonRpc,
  submitDualQuorumClearance,
  toggleLocalTamperDrill
} from './bridgeClient';
import { BlastRadiusTopology } from './components/BlastRadiusTopology';
import { McpDrawer } from './components/McpDrawer';

function verdictLabel(verdict: OverallVerdict): string {
  if (verdict === 'CLEARED_FOR_GAMEDAY') return 'Cleared for GameDay';
  if (verdict === 'HOLD_FOR_QUORUM') return 'Hold for quorum';
  return 'Blocked';
}

function verdictClass(verdict: OverallVerdict): string {
  if (verdict === 'CLEARED_FOR_GAMEDAY') return 'verdict-cleared';
  if (verdict === 'HOLD_FOR_QUORUM') return 'verdict-quorum';
  return 'verdict-blocked';
}

function ticketDotClass(verdict: OverallVerdict): string {
  if (verdict === 'CLEARED_FOR_GAMEDAY') return 'dot-cleared';
  if (verdict === 'HOLD_FOR_QUORUM') return 'dot-quorum';
  return 'dot-blocked';
}

function gateStatusBadge(status: GateStatus): { text: string; cls: string } {
  if (status === 'PASS') return { text: 'Pass', cls: 'gate-pass' };
  if (status === 'PENDING_QUORUM') return { text: 'Quorum', cls: 'gate-pending' };
  return { text: 'Fail', cls: 'gate-fail' };
}

export const App: React.FC = () => {
  const [workspace, setWorkspace] = useState<WorkspaceState | null>(null);
  const [mcpOpen, setMcpOpen] = useState(false);
  const [sreLeadId, setSreLeadId] = useState('acct-sre-elena');
  const [serviceOwnerId, setServiceOwnerId] = useState('acct-owner-kenji');
  const [clearanceRemarks, setClearanceRemarks] = useState(
    'Confirmed primary pager on-call, multi-AZ drain standby, and verified <30s kill-switch drill.'
  );
  const [quorumFeedback, setQuorumFeedback] = useState<{ kind: 'error' | 'success'; text: string } | null>(
    null
  );
  const [exportMode, setExportMode] = useState<'none' | 'markdown' | 'adf'>('none');
  const [exportContent, setExportContent] = useState('');
  const [tamperActive, setTamperActive] = useState(false);

  useEffect(() => {
    void fetchWorkspaceState('CHAOS-412').then((state) => {
      setWorkspace(state);
    });
  }, []);

  const selectedExperiment = useMemo(() => {
    if (!workspace) return null;
    return (
      workspace.experiments.find((e) => e.experimentId === workspace.selectedExperimentId) ??
      workspace.experiments[0]
    );
  }, [workspace]);

  const sreLeads = useMemo(
    () => (workspace?.approvers ?? []).filter((a) => a.role === 'SRE_LEAD'),
    [workspace]
  );

  const serviceOwners = useMemo(
    () => (workspace?.approvers ?? []).filter((a) => a.role === 'SERVICE_OWNER'),
    [workspace]
  );

  if (!workspace || !selectedExperiment) {
    return (
      <div className="app-shell" style={{ padding: '32px', color: '#4B5563' }}>
        Loading ChaosGuard Rovo SRE Control Room...
      </div>
    );
  }

  const { evaluation, blastRadius, ledger, verification } = workspace;
  const interlockArmed = evaluation.passedTechnicalGates === 5 && verification.valid;

  const handleSelectExperiment = async (keyOrId: string) => {
    const next = await fetchWorkspaceState(keyOrId);
    setWorkspace(next);
    setQuorumFeedback(null);
    setExportMode('none');
    setTamperActive(!next.verification.valid);
  };

  const handleRemediateBudget = async () => {
    const next = await applyErrorBudgetRemediation(selectedExperiment.experimentId);
    setWorkspace(next);
    setQuorumFeedback(null);
  };

  const handleTuneBlast = async (canaryPct: number, failoverVerified: boolean) => {
    const next = await applyBlastRadiusTuning(
      selectedExperiment.experimentId,
      canaryPct,
      failoverVerified
    );
    setWorkspace(next);
    setQuorumFeedback(null);
  };

  const handleAttachTripwire = async () => {
    const next = await applyTripwireAttachment(selectedExperiment.experimentId);
    setWorkspace(next);
    setQuorumFeedback(null);
  };

  const handleResolveIncident = async (incidentKey?: string) => {
    const next = await applyIncidentResolution(selectedExperiment.experimentId, incidentKey);
    setWorkspace(next);
    setQuorumFeedback(null);
  };

  const handleVerifyRollback = async () => {
    const next = await applyRollbackVerification(selectedExperiment.experimentId);
    setWorkspace(next);
    setQuorumFeedback(null);
  };

  const handleSealClearance = async (e: React.FormEvent) => {
    e.preventDefault();
    const sreProfile =
      sreLeadId === selectedExperiment.authorId
        ? { accountId: selectedExperiment.authorId, displayName: selectedExperiment.authorName }
        : sreLeads.find((a) => a.accountId === sreLeadId);

    const ownerProfile =
      serviceOwnerId === selectedExperiment.authorId
        ? { accountId: selectedExperiment.authorId, displayName: selectedExperiment.authorName }
        : serviceOwners.find((a) => a.accountId === serviceOwnerId);

    const { result, state } = await submitDualQuorumClearance({
      experimentOrIssueKey: selectedExperiment.experimentId,
      sreLeadId: sreProfile?.accountId ?? sreLeadId,
      sreLeadName: sreProfile?.displayName ?? sreLeadId,
      serviceOwnerId: ownerProfile?.accountId ?? serviceOwnerId,
      serviceOwnerName: ownerProfile?.displayName ?? serviceOwnerId,
      clearanceRemarks,
      postJiraComment: true
    });

    setWorkspace(state);
    if (!result.ok) {
      setQuorumFeedback({ kind: 'error', text: result.error ?? 'Clearance rejected by safety interlock.' });
    } else {
      setQuorumFeedback({
        kind: 'success',
        text: `Dual-quorum GameDay Clearance sealed. Receipt SHA-256: ${result.receiptHash?.slice(0, 16)}...`
      });
    }
  };

  const handleToggleTamper = () => {
    const outcome = toggleLocalTamperDrill(selectedExperiment.experimentId);
    setTamperActive(outcome.tampered);
    setWorkspace(outcome.state);
    setQuorumFeedback(null);
  };

  const handleShowExport = (mode: 'markdown' | 'adf') => {
    const packet = generateExportPacket(selectedExperiment.experimentId);
    setExportMode(mode);
    setExportContent(mode === 'markdown' ? packet.markdown : packet.adfJson);
  };

  const handleExecuteMcp = async (payload: string) => {
    const outcome = await invokeMcpJsonRpc(payload, selectedExperiment.experimentId);
    setWorkspace(outcome.state);
    return outcome.response;
  };

  // Compute compact ticket tab verdict indicators
  const getTabVerdict = (expId: string): OverallVerdict => {
    if (expId === selectedExperiment.experimentId) return evaluation.overallVerdict;
    const exp = workspace.experiments.find((x) => x.experimentId === expId);
    if (!exp) return 'BLOCKED';
    if (exp.dualQuorum) return 'CLEARED_FOR_GAMEDAY';
    if (
      exp.errorBudget.errorBudgetRemainingPct >= 25 &&
      exp.errorBudget.burnRate1h <= 2 &&
      exp.canaryTrafficPct <= 10 &&
      exp.tripwire.autoAbortEnabled &&
      exp.rollback.killSwitchTested &&
      exp.rollback.rollbackRecoverySeconds < 30 &&
      !exp.topology.some((n) =>
        n.activeIncidents.some((i) => i.status === 'OPEN' && (i.severity === 'SEV-1' || i.severity === 'SEV-2'))
      )
    ) {
      return 'HOLD_FOR_QUORUM';
    }
    return 'BLOCKED';
  };

  return (
    <div className="app-shell">
      {/* Quiet Operations Topbar */}
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-group">
            <img src="./icon.svg" alt="" className="brand-mark" />
            <span className="brand-name">ChaosGuard Rovo</span>
            <span className="brand-divider" aria-hidden="true" />
            <span className="brand-context">SRE GameDay safety gate</span>
          </div>

          <div className="topbar-controls">
            <nav className="ticket-strip" aria-label="GameDay experiments">
              {workspace.experiments.map((exp) => {
                const isSelected = exp.experimentId === selectedExperiment.experimentId;
                const tabVerdict = getTabVerdict(exp.experimentId);
                return (
                  <button
                    key={exp.experimentId}
                    type="button"
                    className={`ticket-tab ${isSelected ? 'active' : ''}`}
                    onClick={() => void handleSelectExperiment(exp.experimentId)}
                    data-testid={`tab-${exp.jiraIssueKey}`}
                  >
                    <span className={`status-dot ${ticketDotClass(tabVerdict)}`} aria-hidden="true" />
                    {exp.jiraIssueKey}
                  </button>
                );
              })}
            </nav>

            <span className="mode-meta mono">
              {workspace.mode === 'FORGE_LIVE' ? 'Forge KVS' : 'Forge Custom UI'}
            </span>

            <button
              type="button"
              className="btn"
              onClick={() => setMcpOpen(true)}
              data-testid="open-mcp-drawer-btn"
            >
              <Terminal size={15} strokeWidth={1.6} />
              Rovo MCP
            </button>
          </div>
        </div>
      </header>

      <main className="main-content">
        {/* Hero Header + 4-Metric Telemetry Strip */}
        <section className="hero-header" aria-label="Experiment overview">
          <div className="hero-top">
            <div className="hero-title-block">
              <div className="hero-meta-row">
                <span className="issue-key-tag">{selectedExperiment.jiraIssueKey}</span>
                <span className="tier-tag">{selectedExperiment.targetServiceTier}</span>
                <span className="mono">{selectedExperiment.environment} · {selectedExperiment.regionZone}</span>
                <span>Author: {selectedExperiment.authorName} ({selectedExperiment.authorRole})</span>
                <span className="mono">{selectedExperiment.scheduledWindowUtc}</span>
              </div>
              <h1 className="hero-title">{selectedExperiment.title}</h1>
              <p className="hero-subtitle">{selectedExperiment.faultParameterLabel}</p>
            </div>

            <div className="verdict-cluster">
              <div
                className={`verdict-pill ${verdictClass(evaluation.overallVerdict)}`}
                data-testid="overall-verdict-badge"
              >
                {evaluation.overallVerdict === 'CLEARED_FOR_GAMEDAY' ? (
                  <ShieldCheck size={16} strokeWidth={1.6} />
                ) : evaluation.overallVerdict === 'HOLD_FOR_QUORUM' ? (
                  <Clock size={16} strokeWidth={1.6} />
                ) : (
                  <ShieldAlert size={16} strokeWidth={1.6} />
                )}
                <span>{verdictLabel(evaluation.overallVerdict)}</span>
                <span className="score-readout" data-testid="readiness-score">
                  {evaluation.readinessScore}/100
                </span>
              </div>
            </div>
          </div>

          <div className="stat-strip">
            <div className="stat-cell">
              <span className="stat-label">30-day error budget</span>
              <span
                className={`stat-value ${
                  selectedExperiment.errorBudget.errorBudgetRemainingPct < 25 ? 'tone-danger' : 'tone-ok'
                }`}
              >
                {selectedExperiment.errorBudget.errorBudgetRemainingPct.toFixed(1)}%
              </span>
              <span className="stat-compare">
                {evaluation.errorBudgetRemainingMinutes} min left vs &gt;= 25.0% floor
              </span>
            </div>

            <div className="stat-cell">
              <span className="stat-label">Multi-window burn rate</span>
              <span
                className={`stat-value ${evaluation.effectiveBurnRate > 2.0 ? 'tone-danger' : 'tone-ok'}`}
              >
                {evaluation.effectiveBurnRate.toFixed(1)}x
              </span>
              <span className="stat-compare">
                1h {selectedExperiment.errorBudget.burnRate1h.toFixed(1)}x · 6h{' '}
                {selectedExperiment.errorBudget.burnRate6h.toFixed(1)}x vs &lt;= 2.0x limit
              </span>
            </div>

            <div className="stat-cell">
              <span className="stat-label">Blast-radius slice</span>
              <span
                className={`stat-value ${
                  selectedExperiment.canaryTrafficPct > 10 || blastRadius.tier0ExposedWithoutFailover
                    ? 'tone-danger'
                    : 'tone-ok'
                }`}
              >
                {selectedExperiment.canaryTrafficPct}% canary
              </span>
              <span className="stat-compare">
                {evaluation.estimatedAffectedRps.toLocaleString('en-US')} target RPS vs &lt;= 10% cap
              </span>
            </div>

            <div className="stat-cell">
              <span className="stat-label">Active SEV collisions</span>
              <span
                className={`stat-value ${
                  evaluation.blockingIncidents.length > 0 ? 'tone-danger' : 'tone-ok'
                }`}
              >
                {evaluation.blockingIncidents.length} open
              </span>
              <span className="stat-compare">
                {evaluation.blockingIncidents.length > 0
                  ? `${evaluation.blockingIncidents[0].incident.severity} ${evaluation.blockingIncidents[0].incident.issueKey} blocking`
                  : '0 open SEV-1/SEV-2 across graph'}
              </span>
            </div>
          </div>
        </section>

        {/* Primary Asymmetric Split: Interactive SVG Topology + 6-Gate Interlock */}
        <div className="workspace-split">
          <BlastRadiusTopology
            experiment={selectedExperiment}
            evaluation={evaluation}
            blastRadius={blastRadius}
            onRemediateBudget={() => void handleRemediateBudget()}
            onTuneBlastRadius={(pct, failover) => void handleTuneBlast(pct, failover)}
            onAttachTripwire={() => void handleAttachTripwire()}
            onResolveIncident={(key) => void handleResolveIncident(key)}
            onVerifyRollback={() => void handleVerifyRollback()}
          />

          <aside className="panel" aria-label="6-Gate SRE Interlock Checklist">
            <div className="panel-header">
              <div className="panel-title-group">
                <h2 className="panel-title">Six-gate SRE safety interlock</h2>
                <p className="panel-caption">
                  Deterministic pre-flight policy checks enforced before fault injection
                </p>
              </div>
              <span className="mono" style={{ fontSize: '12px', color: '#4B5563' }}>
                {evaluation.gates.filter((g) => g.status === 'PASS').length}/6 pass
              </span>
            </div>

            <div className="gate-list">
              {evaluation.gates.map((gate) => {
                const badge = gateStatusBadge(gate.status);
                return (
                  <div key={gate.gateId} className="gate-row" data-testid={`gate-${gate.gateId}`}>
                    <div className="gate-row-top">
                      <div className="gate-name-wrap">
                        <span className="gate-icon-slot">
                          {gate.status === 'PASS' ? (
                            <CheckCircle2 size={16} strokeWidth={1.6} color="#047857" />
                          ) : gate.status === 'PENDING_QUORUM' ? (
                            <Clock size={16} strokeWidth={1.6} color="#D97706" />
                          ) : (
                            <XCircle size={16} strokeWidth={1.6} color="#DC2626" />
                          )}
                        </span>
                        <span className="gate-title">{gate.title}</span>
                      </div>
                      <span className={`gate-status-label ${badge.cls}`}>{badge.text}</span>
                    </div>
                    <p className="gate-summary">{gate.summary}</p>
                    <div className="gate-metrics-line">
                      <span>Observed: {gate.metricValue}</span>
                      <span>Limit: {gate.policyLimit}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>
        </div>

        {/* Lower Split: Dual-Quorum Desk + FIPS 180-4 SHA-256 Ledger */}
        <div className="lower-split">
          {/* Dual-Quorum GameDay Clearance Desk */}
          <section className="panel" aria-label="Dual-Quorum GameDay Clearance Desk">
            <div className="panel-header">
              <div className="panel-title-group">
                <h2 className="panel-title">Dual-quorum GameDay sign-off desk</h2>
                <p className="panel-caption">
                  Requires distinct SRE Lead and Service Owner (blocks author {selectedExperiment.authorName})
                </p>
              </div>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  type="button"
                  className="btn btn-compact"
                  onClick={() => handleShowExport('markdown')}
                >
                  <FileText size={14} strokeWidth={1.6} />
                  Markdown
                </button>
                <button
                  type="button"
                  className="btn btn-compact"
                  onClick={() => handleShowExport('adf')}
                >
                  <Copy size={14} strokeWidth={1.6} />
                  Jira ADF
                </button>
              </div>
            </div>

            <div className="panel-body">
              <div
                className={`interlock-banner ${
                  evaluation.overallVerdict === 'CLEARED_FOR_GAMEDAY'
                    ? 'interlock-cleared'
                    : interlockArmed
                      ? 'interlock-armed'
                      : 'interlock-locked'
                }`}
              >
                {evaluation.overallVerdict === 'CLEARED_FOR_GAMEDAY' ? (
                  <ShieldCheck size={16} strokeWidth={1.6} style={{ flexShrink: 0, marginTop: 2 }} />
                ) : interlockArmed ? (
                  <Unlock size={16} strokeWidth={1.6} style={{ flexShrink: 0, marginTop: 2 }} />
                ) : (
                  <Lock size={16} strokeWidth={1.6} style={{ flexShrink: 0, marginTop: 2 }} />
                )}
                <span>
                  {!verification.valid
                    ? 'Fail-closed lock active: SHA-256 Audit Ledger tamper detected. Restore verified chain before sign-off.'
                    : evaluation.overallVerdict === 'CLEARED_FOR_GAMEDAY'
                      ? 'GameDay clearance sealed with dual-quorum cryptographic receipt.'
                      : interlockArmed
                        ? 'All 5 technical gates passed. Interlock armed for SRE Lead + Service Owner sign-off.'
                        : `Hardware interlock locked (${evaluation.passedTechnicalGates}/5 technical gates passing). Remediate failing gates above first.`}
                </span>
              </div>

              <form onSubmit={(e) => void handleSealClearance(e)}>
                <div className="form-grid">
                  <div className="field">
                    <label htmlFor="sre-lead-select">SRE Lead signer</label>
                    <select
                      id="sre-lead-select"
                      value={sreLeadId}
                      onChange={(e) => setSreLeadId(e.target.value)}
                      data-testid="sre-lead-select"
                    >
                      {sreLeads.map((person) => (
                        <option key={person.accountId} value={person.accountId}>
                          {person.displayName} — {person.squad}
                        </option>
                      ))}
                      <option value={selectedExperiment.authorId}>
                        {selectedExperiment.authorName} (Author — test self-approval block)
                      </option>
                    </select>
                  </div>

                  <div className="field">
                    <label htmlFor="service-owner-select">Service Owner signer</label>
                    <select
                      id="service-owner-select"
                      value={serviceOwnerId}
                      onChange={(e) => setServiceOwnerId(e.target.value)}
                      data-testid="service-owner-select"
                    >
                      {serviceOwners.map((person) => (
                        <option key={person.accountId} value={person.accountId}>
                          {person.displayName} — {person.squad}
                        </option>
                      ))}
                      <option value={selectedExperiment.authorId}>
                        {selectedExperiment.authorName} (Author — test self-approval block)
                      </option>
                    </select>
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="clearance-remarks-input">Clearance verification remarks</label>
                  <textarea
                    id="clearance-remarks-input"
                    value={clearanceRemarks}
                    onChange={(e) => setClearanceRemarks(e.target.value)}
                    data-testid="clearance-remarks-input"
                  />
                </div>

                <div className="form-actions">
                  <span className="panel-caption">
                    Author <span className="mono">{selectedExperiment.authorId}</span> blocked from sign-off
                  </span>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={!interlockArmed}
                    data-testid="seal-clearance-btn"
                  >
                    <ShieldCheck size={15} strokeWidth={1.6} />
                    Seal GameDay clearance
                  </button>
                </div>
              </form>

              {quorumFeedback && (
                <div
                  className={`feedback-banner ${
                    quorumFeedback.kind === 'error' ? 'feedback-error' : 'feedback-success'
                  }`}
                  data-testid="quorum-feedback"
                >
                  {quorumFeedback.text}
                </div>
              )}

              {selectedExperiment.dualQuorum && (
                <div className="receipt-box" data-testid="clearance-receipt-box">
                  <div style={{ fontSize: '12px', fontWeight: 600, color: '#047857' }}>
                    Sealed FIPS 180-4 SHA-256 GameDay Clearance Receipt
                  </div>
                  <div style={{ fontSize: '12px', color: '#4B5563' }}>
                    {selectedExperiment.dualQuorum.sreLeadName} (SRE Lead) +{' '}
                    {selectedExperiment.dualQuorum.serviceOwnerName} (Service Owner)
                  </div>
                  <div className="receipt-hash">{selectedExperiment.dualQuorum.receiptHash}</div>
                </div>
              )}

              {exportMode !== 'none' && (
                <pre className="export-preview">{exportContent}</pre>
              )}
            </div>
          </section>

          {/* FIPS 180-4 SHA-256 Tamper-Evident Audit Ledger */}
          <section className="panel" aria-label="FIPS 180-4 SHA-256 GameDay Audit Ledger">
            <div className="panel-header">
              <div className="panel-title-group">
                <h2 className="panel-title">FIPS 180-4 SHA-256 GameDay audit ledger</h2>
                <p className="panel-caption">
                  Immutable hash-chained event trail persisted in Forge KVS
                </p>
              </div>
              <button
                type="button"
                className={`btn btn-compact ${tamperActive ? 'btn-emerald-outline' : 'btn-danger-outline'}`}
                onClick={handleToggleTamper}
                data-testid="tamper-drill-btn"
              >
                <AlertOctagon size={14} strokeWidth={1.6} />
                {tamperActive ? 'Restore verified ledger' : 'Run tamper drill'}
              </button>
            </div>

            <div className="panel-body">
              <div
                className={`ledger-status-bar ${verification.valid ? 'ledger-ok' : 'ledger-tampered'}`}
                data-testid="ledger-integrity-bar"
              >
                <span>
                  {verification.valid ? 'Chain verified' : 'Tamper detected'} — {verification.reason}
                </span>
                <span className="mono">Head: {verification.headHash.slice(0, 14)}</span>
              </div>

              <div className="ledger-entries">
                {[...ledger].reverse().map((entry) => {
                  const isBroken = verification.brokenAtSequence === entry.sequence;
                  return (
                    <div
                      key={`${entry.sequence}-${entry.entryHash}`}
                      className={`ledger-row ${isBroken ? 'broken' : ''}`}
                    >
                      <div className="ledger-row-head">
                        <span className="ledger-event-name">
                          #{entry.sequence} {entry.eventType}
                        </span>
                        <span className="ledger-hash-pair">
                          hash {entry.entryHash.slice(0, 12)} · prev {entry.previousHash.slice(0, 8)}
                        </span>
                      </div>
                      <div className="ledger-summary-text">{entry.summary}</div>
                      <div className="ledger-hash-pair">
                        Actor: {entry.actorName} · {entry.timestampIso}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        </div>
      </main>

      <McpDrawer
        open={mcpOpen}
        experiment={selectedExperiment}
        onClose={() => setMcpOpen(false)}
        onExecuteJsonRpc={handleExecuteMcp}
      />
    </div>
  );
};
