/**
 * RecordCreateRoute — what `/:objectName/new` renders (ADR-0158 D3, E3).
 *
 * The record page the record route would open for this object in this app
 * decides: when it declares `serves: ['create']`, New opens that page in create
 * mode (`RecordCreateView`); otherwise it is the object's form, exactly as
 * before (`RecordFormPage`). Save replaces the URL with `/record/:id` so the
 * page opens on the saved record; Cancel goes back the way `RecordFormPage`
 * does.
 */
import { useCallback, useMemo } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { readRecordFormAiDraft } from '../utils/recordFormAiDraft.js';
import { pageServesCreate } from '@objectstack/spec/ui';
import { usePageAssignment, useMetadata } from '@object-ui/react';
import { SkeletonDetail } from '../skeletons/index.js';
import { matchAppBySegment } from '../utils/appRoute.js';
import { RecordFormPage } from './RecordFormPage.js';
import { RecordCreateView } from './RecordCreateView.js';

export interface RecordCreateRouteProps {
  dataSource: any;
  objects: any[];
}

export function RecordCreateRoute({ dataSource, objects }: RecordCreateRouteProps) {
  const { appName, objectName } = useParams<{ appName?: string; objectName?: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const { apps } = useMetadata();
  const routeAppName = matchAppBySegment(apps, appName)?.name;
  const { page, loading } = usePageAssignment(objectName, { app: routeAppName });
  const objectDef = useMemo(() => objects.find((o: any) => o.name === objectName), [objects, objectName]);

  // The create's opening values: an AI chat draft ("Open the full form",
  // objectstack#28104) rides in the router state, and the query string (a
  // related list's parent link, a seed) wins per field, as in `RecordFormPage`.
  const prefill = useMemo(() => {
    const entries: Array<[string, string]> = [];
    for (const [k, v] of searchParams.entries()) if (k && v) entries.push([k, v]);
    const merged = { ...readRecordFormAiDraft(location.state), ...Object.fromEntries(entries) };
    return Object.keys(merged).length > 0 ? merged : undefined;
  }, [searchParams, location.state]);

  const base = appName ? `/apps/${appName}` : '';
  const listUrl = `${base}/${objectName}`;
  const goBack = useCallback(() => {
    const entryIndex = (window.history.state as { idx?: unknown } | null)?.idx;
    if (typeof entryIndex === 'number' && entryIndex > 0) navigate(-1);
    else navigate(listUrl, { replace: true });
  }, [navigate, listUrl]);
  const handOff = useCallback((saved: any) => {
    const id = saved?.id ?? saved?._id;
    if (id == null || id === '') { goBack(); return; }
    navigate(`${base}/${objectName}/record/${encodeURIComponent(String(id))}`, { replace: true });
  }, [navigate, base, objectName, goBack]);

  if (loading) return <SkeletonDetail />;
  if (!objectName || !objectDef || !pageServesCreate(page)) return <RecordFormPage mode="create" />;
  return (
    <RecordCreateView
      dataSource={dataSource}
      objectName={objectName}
      objectDef={objectDef}
      page={page}
      prefill={prefill}
      onCreated={handOff}
      onCancel={goBack}
    />
  );
}
