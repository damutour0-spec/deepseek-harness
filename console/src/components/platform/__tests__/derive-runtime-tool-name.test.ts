import { describe, expect, it } from 'vitest';
import { deriveRuntimeToolName } from '../useStudio';

describe('deriveRuntimeToolName (C2)', () => {
  it('uses the last asset id segment, lowercased', () => {
    expect(deriveRuntimeToolName('tool.qms.read_anomaly')).toBe('read_anomaly');
    expect(deriveRuntimeToolName('tool.qms.ReadAnomaly')).toBe('readanomaly');
  });

  it('falls back to read when the last segment is not a valid runtimeToolName', () => {
    expect(deriveRuntimeToolName('tool.ui.verify.01')).toBe('read');
    expect(deriveRuntimeToolName('')).toBe('read');
    expect(deriveRuntimeToolName('tool.')).toBe('read');
  });

  it('keeps already-valid hyphenated names', () => {
    expect(deriveRuntimeToolName('tool.my-tool')).toBe('my-tool');
  });
});
