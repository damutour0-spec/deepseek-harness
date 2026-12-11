/**
 * EAAGP-001 S7 建议动作生成（只建议，不执行）。
 * 枚举与 adr-contract-drafts.md D-AST-05 一致：none/review/suggestReevaluate/suggestRebind/
 * suggestUpgrade/suggestRebase/blockNewConsumption。
 */
export type SuggestedAction =
  | 'none' | 'review' | 'suggestReevaluate' | 'suggestRebind'
  | 'suggestUpgrade' | 'suggestRebase' | 'blockNewConsumption';

export function suggestAction(input: {
  compatibility: 'COMPATIBLE' | 'INCOMPATIBLE' | 'UNKNOWN';
  affectedType: string;
  directness: string;
}): { action: SuggestedAction; reason: string } {
  if (input.compatibility === 'COMPATIBLE') return { action: 'none', reason: 'validation evidence indicates compatibility' };
  if (input.compatibility === 'INCOMPATIBLE') {
    if (input.affectedType === 'assignment') return { action: 'suggestUpgrade', reason: 'runtime assignment consumes an incompatible change' };
    if (input.affectedType === 'asset_version') return { action: 'suggestReevaluate', reason: 'dependent asset consumes an incompatible schema change' };
    return { action: 'review', reason: 'incompatible change requires human review before consumption' };
  }
  if (input.directness === 'runtime') return { action: 'review', reason: 'runtime consumer has no compatibility evidence' };
  return { action: 'review', reason: 'no validation evidence for this dependent' };
}
