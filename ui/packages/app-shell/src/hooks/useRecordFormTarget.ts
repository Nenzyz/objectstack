/**
 * useRecordFormTarget — the one place every New entrance asks where a create
 * goes (ADR-0158 D3).
 *
 * It wraps `resolveRecordFormTarget` with the answer to "does this object's
 * record page declare `serves: ['create']`?" (`useRecordPageServesCreate`, the record route's
 * own page ladder). The answer is synchronous when the `page` metadata type is
 * loaded, and a promise when it is not, so a first click is never decided on an
 * empty cache. Only a create asks: an edit never waits and never changes.
 */
import { useCallback } from 'react';
import { useMetadata, useRecordPageServesCreate } from '@object-ui/react';
import { matchAppBySegment } from '../utils/appRoute.js';
import { resolveRecordFormTarget, type RecordFormTarget } from '../utils/recordFormNavigation.js';

type TargetOpts = Omit<Parameters<typeof resolveRecordFormTarget>[0], 'createPage'>;

export function useRecordFormTarget(appSegment: string | undefined) {
  const servesCreate = useRecordPageServesCreate();
  const { apps } = useMetadata();
  const appName = matchAppBySegment(apps, appSegment)?.name;
  return useCallback(
    (opts: TargetOpts): RecordFormTarget | Promise<RecordFormTarget> => {
      const record = opts.record;
      const rawId = record?.id ?? record?._id;
      const isCreate = !(record && rawId != null && rawId !== '');
      const objectName = opts.objectDef?.name;
      if (!isCreate || !objectName) return resolveRecordFormTarget(opts);
      const answer = servesCreate(objectName, appName);
      if (typeof answer === 'boolean') return resolveRecordFormTarget({ ...opts, createPage: answer });
      return answer.then((createPage) => resolveRecordFormTarget({ ...opts, createPage }));
    },
    [servesCreate, appName],
  );
}

/** Run `apply` on the target now, or when its promise settles. */
export function whenTarget(
  target: RecordFormTarget | Promise<RecordFormTarget>,
  apply: (target: RecordFormTarget) => void,
): void | Promise<void> {
  if (target instanceof Promise) return target.then(apply);
  apply(target);
}
