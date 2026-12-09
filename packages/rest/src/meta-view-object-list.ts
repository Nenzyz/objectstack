// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * CD6 — the view switcher's list: `GET /meta/view?object=<object>`.
 *
 * The views of one object, ordered by `order` then name. Two packages can each
 * serve a default form under the same key (`<object>.form`); one is kept, by
 * the one default-form rule (`dropOutrankedDefaultForms`, `@objectstack/spec/ui`),
 * so the answer does not depend on the order the registry listed them in. The
 * by-item read, the app bundle, the console and the data adapter ask the same
 * rule. Named forms and list views are untouched.
 */

import { dropOutrankedDefaultForms } from '@objectstack/spec/ui';

export function viewsOfObject(list: readonly any[], object: string): any[] {
    return dropOutrankedDefaultForms(
        list.filter((v: any) => v && typeof v === 'object' && v.viewKind && v.object === object),
    ).sort((a: any, b: any) =>
        ((a.order ?? 0) as number) - ((b.order ?? 0) as number) ||
        String(a.name).localeCompare(String(b.name)));
}
