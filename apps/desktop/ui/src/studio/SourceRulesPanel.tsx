import { useMemo, useState } from 'react';
import { useProject } from '../project/store';
import type { SourceRule, SourceRuleKind, ExactTime } from '../bindings';
import { Button } from '../components/Button';

function formatTime(time: ExactTime): string {
  const num = parseFloat(time.num);
  const den = parseFloat(time.den);
  if (den === 0) return '0:00';
  const seconds = num / den;
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function formatRange(start: ExactTime, end: ExactTime): string {
  return `${formatTime(start)} – ${formatTime(end)}`;
}

function gcd(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) {
    [a, b] = [b, a % b];
  }
  return a;
}

function decimalToExactTime(decimal: string): ExactTime | null {
  if (decimal === '' || isNaN(Number(decimal))) return null;
  const value = Number(decimal);
  if (value < 0) return null;
  if (!Number.isFinite(value)) return null;
  const dotIndex = decimal.indexOf('.');
  if (dotIndex === -1) {
    return { num: String(Math.trunc(value)), den: '1' };
  }
  const decimals = decimal.length - dotIndex - 1;
  const factor = Math.pow(10, decimals);
  const num = Math.round(value * factor);
  const den = factor;
  const g = gcd(num, den);
  return { num: String(num / g), den: String(den / g) };
}

function validateTimeInput(value: string): string | null {
  if (value === '') return 'Required';
  if (isNaN(Number(value))) return 'Must be a number';
  if (Number(value) < 0) return 'Must be ≥ 0';
  if (!Number.isFinite(Number(value))) return 'Must be finite';
  return null;
}

interface SourceRulesPanelProps {
  onClose?: () => void;
}

export function SourceRulesPanel({ onClose }: SourceRulesPanelProps) {
  const { state, edit } = useProject();
  const [showAddForm, setShowAddForm] = useState(false);
  const [newRuleMediaId, setNewRuleMediaId] = useState('');
  const [newRuleKind, setNewRuleKind] = useState<SourceRuleKind>('never_use');
  const [newRuleIn, setNewRuleIn] = useState('0');
  const [newRuleOut, setNewRuleOut] = useState('10');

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

  const handleToggleRule = async (rule: SourceRule) => {
    await edit({
      type: 'set_source_rule',
      kind: rule.kind,
      media_id: rule.media,
      source_in: rule.start,
      source_out: rule.end,
      enabled: false,
    });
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

  const inError = validateTimeInput(newRuleIn);
  const outError = validateTimeInput(newRuleOut);
  const rangeError = !inError && !outError && Number(newRuleIn) >= Number(newRuleOut)
    ? 'In must be < Out'
    : null;
  const canSubmit = !!newRuleMediaId && !inError && !outError && !rangeError;

  const handleAddRule = async () => {
    if (!canSubmit) return;

    const sourceIn = decimalToExactTime(newRuleIn);
    const sourceOut = decimalToExactTime(newRuleOut);
    if (!sourceIn || !sourceOut) return;

    await edit({
      type: 'set_source_rule',
      kind: newRuleKind,
      media_id: newRuleMediaId,
      source_in: sourceIn,
      source_out: sourceOut,
      enabled: true,
    });

    setShowAddForm(false);
    setNewRuleMediaId('');
    setNewRuleIn('0');
    setNewRuleOut('10');
  };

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
          onClick={() => setShowAddForm(true)}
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
            onClick={() => setShowAddForm(!showAddForm)}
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
            <label style={{ display: 'block', fontSize: 'var(--font-size-xs)', marginBottom: 'var(--space-1)' }}>
              Media
            </label>
            <select
              value={newRuleMediaId}
              onChange={(e) => setNewRuleMediaId(e.target.value)}
              style={{ width: '100%', padding: 'var(--space-1)', fontSize: 'var(--font-size-xs)' }}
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
            <label style={{ display: 'block', fontSize: 'var(--font-size-xs)', marginBottom: 'var(--space-1)' }}>
              Type
            </label>
            <select
              value={newRuleKind}
              onChange={(e) => setNewRuleKind(e.target.value as SourceRuleKind)}
              style={{ width: '100%', padding: 'var(--space-1)', fontSize: 'var(--font-size-xs)' }}
            >
              <option value="never_use">Never Use</option>
              <option value="prefer">Prefer</option>
            </select>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-2)', marginBottom: 'var(--space-2)' }}>
            <div>
              <label style={{ display: 'block', fontSize: 'var(--font-size-xs)', marginBottom: 'var(--space-1)' }}>
                In (seconds)
              </label>
              <input
                type="number"
                value={newRuleIn}
                onChange={(e) => setNewRuleIn(e.target.value)}
                min="0"
                step="0.1"
                style={{ width: '100%', padding: 'var(--space-1)', fontSize: 'var(--font-size-xs)' }}
              />
              {(inError || rangeError) && (
                <div style={{ color: 'var(--color-error, #c00)', fontSize: 'var(--font-size-xs)', marginTop: '2px' }}>
                  {inError ?? rangeError}
                </div>
              )}
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 'var(--font-size-xs)', marginBottom: 'var(--space-1)' }}>
                Out (seconds)
              </label>
              <input
                type="number"
                value={newRuleOut}
                onChange={(e) => setNewRuleOut(e.target.value)}
                min="0"
                step="0.1"
                style={{ width: '100%', padding: 'var(--space-1)', fontSize: 'var(--font-size-xs)' }}
              />
              {(outError || rangeError) && (
                <div style={{ color: 'var(--color-error, #c00)', fontSize: 'var(--font-size-xs)', marginTop: '2px' }}>
                  {outError ?? rangeError}
                </div>
              )}
            </div>
          </div>
          <Button
            primary
            onClick={handleAddRule}
            disabled={!canSubmit}
            style={{ width: '100%', fontSize: 'var(--font-size-xs)' }}
          >
            Add Rule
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
                    onClick={() => handleDeleteRule(rule)}
                    style={{ padding: '2px 6px', fontSize: 'var(--font-size-xs)' }}
                    title="Remove rule"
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
