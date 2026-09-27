import type { ViewKind, ViewScopePreset } from '../types';

/** Whether a view scope setting applies to the `kind` view: `both` names each view, `none` neither. */
export function viewScopeIncludes(
  preset: ViewScopePreset,
  kind: ViewKind
): boolean {
  return preset === 'both' || preset === kind;
}
