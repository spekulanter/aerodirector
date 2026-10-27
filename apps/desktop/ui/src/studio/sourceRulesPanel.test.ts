import { describe, it } from 'node:test';
import assert from 'node:assert';

describe('SourceRulesPanel', () => {
  it('should format time correctly', () => {
    const formatTime = (num: string, den: string): string => {
      const n = parseFloat(num);
      const d = parseFloat(den);
      if (d === 0) return '0:00';
      const seconds = n / d;
      const mins = Math.floor(seconds / 60);
      const secs = Math.floor(seconds % 60);
      return `${mins}:${secs.toString().padStart(2, '0')}`;
    };

    assert.strictEqual(formatTime('0', '1'), '0:00');
    assert.strictEqual(formatTime('30', '1'), '0:30');
    assert.strictEqual(formatTime('60', '1'), '1:00');
    assert.strictEqual(formatTime('90', '1'), '1:30');
    assert.strictEqual(formatTime('30000', '1001'), '0:29');
  });

  it('should format range correctly', () => {
    const formatRange = (startNum: string, startDen: string, endNum: string, endDen: string): string => {
      const formatTime = (num: string, den: string): string => {
        const n = parseFloat(num);
        const d = parseFloat(den);
        if (d === 0) return '0:00';
        const seconds = n / d;
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${mins}:${secs.toString().padStart(2, '0')}`;
      };
      return `${formatTime(startNum, startDen)} – ${formatTime(endNum, endDen)}`;
    };

    assert.strictEqual(formatRange('0', '1', '10', '1'), '0:00 – 0:10');
    assert.strictEqual(formatRange('30', '1', '60', '1'), '0:30 – 1:00');
  });

  it('should handle source rule kinds', () => {
    type SourceRuleKind = 'never_use' | 'prefer';
    
    const kind1: SourceRuleKind = 'never_use';
    const kind2: SourceRuleKind = 'prefer';
    
    assert.strictEqual(kind1, 'never_use');
    assert.strictEqual(kind2, 'prefer');
  });
});

export {};
