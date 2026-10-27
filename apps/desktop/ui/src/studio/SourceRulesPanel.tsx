import { useMemo, useState } from 'react';
import { useProject } from '../project/store';
import type { SourceRule, SourceRuleKind, ExactTime } from '../bindings';
import { Button } from '../components/Button';
import {
  parseDecimalExactTime,
  validateTimeInput,
  formatTime,
  formatRange,
  exactTimeToInputValue,
  compareExactTime,
  resolveEditedTime,
} from './sourceRulesHelpers';

interface SourceRulesPanelProps {
  onClose?: () => void;
}

export function SourceRulesPanel({ onClose }: SourceRulesPanelProps) {
  const { state, edit } = useProject();
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingRule, setEditingRule] = useState<SourceRule | null>(null);
  const [formMediaId, setFormMediaId] = useState('');
  const [formKind, setFormKind] = useState<SourceRuleKind>('never_use');
  const [formIn, setFormIn] = useState('0');
  const [formOut, setFormOut] = useState('10');
  const [originalStart, setOriginalStart] = useState<ExactTime | null>(null);
  const [originalEnd, setOriginalEnd] = useState<ExactTime | null>(null);
  const [originalInDisplay, setOriginalInDisplay] = useState('');
  const [originalOutDisplay, setOriginalOutDisplay] = useState('');

  const sourceRules = state?.timeline.source_rules ?? [];
  const media = state?.media ?? [];

  const rulesByMedia = useMemo(() => {
    const grouped = new Map<string, SourceRule[]>();
    for (const rule of sourceRules) {
      const existing = grouped.get(rule.media) ?? [];
      existing.push(rule);
      grouped.set(rule.media, existing);
    }
    return grouped;
  }, [sourceRules]);

  const openAddForm = () => {
    setEditingRule(null);
    setFormMediaId('');
    setFormKind('never_use');
    setFormIn('0');
    setFormOut('10');
    setOriginalStart(null);
    setOriginalEnd(null);
    setOriginalInDisplay('');
    setOriginalOutDisplay('');
    setShowAddForm(true);
  };

  const openEditForm = (rule: SourceRule) => {
    setEditingRule(rule);
    setFormMediaId(rule.media);
    setFormKind(rule.kind);
    const inDisplay = exactTimeToInputValue(rule.start);
    const outDisplay = exactTimeToInputValue(rule.end);
    setFormIn(inDisplay);
    setFormOut(outDisplay);
    setOriginalStart(rule.start);
    setOriginalEnd(rule.end);
    setOriginalInDisplay(inDisplay);
    setOriginalOutDisplay(outDisplay);
    setShowAddForm(true);
  };

  const cancelForm = () => {
    setShowAddForm(false);
    setEditingRule(null);
  };

  const handleDeleteRule = async (rule: SourceRule) => {
    await edit({
      type: 'set_source_rule',
      kind: rule.kind,
      media_id: rule.media,
      source_in: rule.start,
      source_out: rule.end,
      enabled: false,
    });
  };

  const inError = validateTimeInput(formIn);
  const outError = validateTimeInput(formOut);
  const parsedIn = !inError ? resolveEditedTime(formIn, originalInDisplay, originalStart) : null;
  const parsedOut = !outError ? resolveEditedTime(formOut, originalOutDisplay, originalEnd) : null;
  const rangeError = parsedIn && parsedOut && compareExactTime(parsedIn, parsedOut) >= 0
    ? 'In must be < Out'
    : null;
  const canSubmit = !!formMediaId && !inError && !outError && !rangeError;

  const handleSubmit = async () => {
    if (!canSubmit) return;

    const sourceIn = resolveEditedTime(formIn, originalInDisplay, originalStart);
    const sourceOut = resolveEditedTime(formOut, originalOutDisplay, originalEnd);
    if (!sourceIn || !sourceOut) return;

    if (editingRule) {
      await edit({
        type: 'set_source_rule',
        kind: editingRule.kind,
        media_id: editingRule.media,
        source_in: editingRule.start,
        source_out: editingRule.end,
        enabled: false,
      });
    }

    await edit({
      type: 'set_source_rule',
      kind: formKind,
      media_id: formMediaId,
      source_in: sourceIn,
      source_out: sourceOut,
      enabled: true,
    });

    cancelForm();
  };

  const inErrorId = 'source-rule-in-error';
  const outErrorId = 'source-rule-out-error';

  if (sourceRules.length === 0 && !showAddForm) {
    return (
      <div style={{ padding: 'var(--space-3)', borderBottom: '1px solid var(--color-border)' }}>
        <h4 style={{ margin: '0 0 var(--space-2) 0', fontSize: 'var(--font-size-sm)' }}>
          Source Rules
        </h4>
        <p style={{ color: 'var(--color-text-muted)', fontSize: 'var(--font-size-xs)', margin: 0 }}>
          No source rules defined. Rules control which parts of media the automatic planner can use.
        </p>
        <Button
          onClick={openAddForm}
          style={{ marginTop: 'var(--space-2)', width: '100%', fontSize: 'var(--font-size-xs)' }}
        >
          Add Rule
        </Button>
      </div>
    );
  }

  return (
    <div style={{ padding: 'var(--space-3)', borderBottom: '1px solid var(--color-border)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-2)' }}>
        <h4 style={{ margin: 0, fontSize: 'var(--font-size-sm)' }}>
          Source Rules ({sourceRules.length})
        </h4>
        <div style={{ display: 'flex', gap: 'var(--space-1)' }}>
          <Button
            onClick={showAddForm ? cancelForm : openAddForm}
            style={{ fontSize: 'var(--font-size-xs)', padding: 'var(--space-1) var(--space-2)' }}
          >
            {showAddForm ? 'Cancel' : '+ Add'}
          </Button>
          {onClose && (
            <Button
              onClick={onClose}
              style={{ fontSize: 'var(--font-size-xs)', padding: 'var(--space-1) var(--space-2)' }}
            >
              ✕
            </Button>
          )}
        </div>
      </div>

      {showAddForm && (
        <div style={{ marginBottom: 'var(--space-3)', padding: 'var(--space-2)', background: 'var(--color-bg-secondary)', borderRadius: 'var(--radius-sm)' }}>
          <div style={{ marginBottom: 'var(--space-2)' }}>
            <label htmlFor="source-rule-media" style={{ display: 'block', fontSize: 'var(--font-size-xs)', marginBottom: 'var(--space-1)' }}>
              Media
            </label>
            <select
              id="source-rule-media"
              value={formMediaId}
              onChange={(e) => setFormMediaId(e.target.value)}
              style={{ width: '100%', padding: 'var(--space-1)', fontSize: 'var(--font-size-xs)' }}
              aria-label="Select media for source rule"
            >
              <option value="">Select media...</option>
              {media.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.original_path.split(/[\\/]/).pop()}
                </option>
              ))}
            </select>
          </div>
          <div style={{ marginBottom: 'var(--space-2)' }}>
            <label htmlFor="source-rule-kind" style={{ display: 'block', fontSize: 'var(--font-size-xs)', marginBottom: 'var(--space-1)' }}>
              Type
            </label>
            <select
              id="source-rule-kind"
              value={formKind}
              onChange={(e) => setFormKind(e.target.value as SourceRuleKind)}
              style={{ width: '100%', padding: 'var(--space-1)', fontSize: 'var(--font-size-xs)' }}
              aria-label="Select rule type"
            >
              <option value="never_use">Never Use</option>
              <option value="prefer">Prefer</option>
            </select>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-2)', marginBottom: 'var(--space-2)' }}>
            <div>
              <label htmlFor="source-rule-in" style={{ display: 'block', fontSize: 'var(--font-size-xs)', marginBottom: 'var(--space-1)' }}>
                In (seconds)
              </label>
              <input
                id="source-rule-in"
                type="text"
                inputMode="decimal"
                value={formIn}
                onChange={(e) => setFormIn(e.target.value)}
                aria-label="Source in time in seconds"
                aria-invalid={!!inError}
                aria-describedby={inError ? inErrorId : undefined}
                style={{ width: '100%', padding: 'var(--space-1)', fontSize: 'var(--font-size-xs)' }}
              />
              {inError && (
                <div id={inErrorId} role="alert" style={{ color: 'var(--color-error, #c00)', fontSize: 'var(--font-size-xs)', marginTop: '2px' }}>
                  {inError}
                </div>
              )}
            </div>
            <div>
              <label htmlFor="source-rule-out" style={{ display: 'block', fontSize: 'var(--font-size-xs)', marginBottom: 'var(--space-1)' }}>
                Out (seconds)
              </label>
              <input
                id="source-rule-out"
                type="text"
                inputMode="decimal"
                value={formOut}
                onChange={(e) => setFormOut(e.target.value)}
                aria-label="Source out time in seconds"
                aria-invalid={!!outError || !!rangeError}
                aria-describedby={outError ? outErrorId : rangeError ? outErrorId : undefined}
                style={{ width: '100%', padding: 'var(--space-1)', fontSize: 'var(--font-size-xs)' }}
              />
              {(outError || rangeError) && (
                <div id={outErrorId} role="alert" style={{ color: 'var(--color-error, #c00)', fontSize: 'var(--font-size-xs)', marginTop: '2px' }}>
                  {outError ?? rangeError}
                </div>
              )}
            </div>
          </div>
          <Button
            primary
            onClick={handleSubmit}
            disabled={!canSubmit}
            style={{ width: '100%', fontSize: 'var(--font-size-xs)' }}
            aria-label={editingRule ? 'Update source rule' : 'Add source rule'}
          >
            {editingRule ? 'Update Rule' : 'Add Rule'}
          </Button>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
        {Array.from(rulesByMedia.entries()).map(([mediaId, rules]) => {
          const mediaItem = media.find((m) => m.id === mediaId);
          const mediaName = mediaItem?.original_path.split(/[\\/]/).pop() ?? mediaId;

          return (
            <div key={mediaId}>
              <div style={{ fontSize: 'var(--font-size-xs)', fontWeight: 600, marginBottom: 'var(--space-1)', color: 'var(--color-text-secondary)' }}>
                {mediaName}
              </div>
              {rules.map((rule, idx) => (
                <div
                  key={`${rule.media}-${rule.kind}-${rule.start.num}-${rule.end.num}-${idx}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 'var(--space-2)',
                    padding: 'var(--space-1)',
                    background: 'var(--color-bg-secondary)',
                    borderRadius: 'var(--radius-sm)',
                    fontSize: 'var(--font-size-xs)',
                    marginBottom: 'var(--space-1)',
                  }}
                >
                  <span
                    style={{
                      padding: '2px 6px',
                      borderRadius: 'var(--radius-sm)',
                      background: rule.kind === 'never_use' ? 'var(--color-error-bg, #fee)' : 'var(--color-success-bg, #efe)',
                      color: rule.kind === 'never_use' ? 'var(--color-error, #c00)' : 'var(--color-success, #080)',
                      fontWeight: 600,
                    }}
                  >
                    {rule.kind === 'never_use' ? 'NEVER' : 'PREFER'}
                  </span>
                  <span style={{ flex: 1, color: 'var(--color-text-secondary)' }}>
                    {formatRange(rule.start, rule.end)}
                  </span>
                  <Button
                    onClick={() => openEditForm(rule)}
                    style={{ padding: '2px 6px', fontSize: 'var(--font-size-xs)' }}
                    title="Edit rule"
                    aria-label={`Edit ${rule.kind === 'never_use' ? 'never use' : 'prefer'} rule ${formatRange(rule.start, rule.end)}`}
                  >
                    ✎
                  </Button>
                  <Button
                    onClick={() => handleDeleteRule(rule)}
                    style={{ padding: '2px 6px', fontSize: 'var(--font-size-xs)' }}
                    title="Remove rule"
                    aria-label={`Remove ${rule.kind === 'never_use' ? 'never use' : 'prefer'} rule ${formatRange(rule.start, rule.end)}`}
                  >
                    ✕
                  </Button>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
