import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { errorMessage } from '@/lib/format';
import { publicMediaUrl } from '@/lib/media';
import type { HomepageSection, MediaAsset } from '@/lib/types';
import { useAuth } from '@/auth/AuthProvider';
import MediaPicker from '@/components/MediaPicker';
import { Alert, PageHeader, PageLoader, Spinner } from '@/components/ui';

// Both pages are saved as "Brand intro" sections; the website recognises them by their title.
const PAGES = {
  about: { title: 'About us', match: /^about/i, help: 'Tell customers your story.', textLabel: 'Your story', imageLabel: 'Photo (optional)' },
  size: { title: 'Size chart', match: /size\s*(chart|guide)/i, help: 'Upload one or more size charts. Product pages link to it beside the sizes.', textLabel: 'Notes (optional)', imageLabel: 'Size chart image' },
} as const;

export default function ContentPageEditor({ kind }: { kind: keyof typeof PAGES }) {
  const page = PAGES[kind];
  const { activeStore } = useAuth();
  const storeId = activeStore?.store_id;
  const readOnly = activeStore?.store.status !== 'active';

  const [section, setSection] = useState<HomepageSection | null>(null);
  const [count, setCount] = useState(0);
  const [body, setBody] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const many = kind === 'size';
  const add = (paths: string[]) => { setImages((old) => (many ? Array.from(new Set([...old, ...paths])).slice(0, 12) : paths.slice(0, 1))); setPicking(false); };
  const [onHome, setOnHome] = useState(false);
  const [picking, setPicking] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fill = (s: HomepageSection | null) => {
    setSection(s);
    setBody(s?.body ?? '');
    const saved = Array.isArray(s?.config.images) ? (s.config.images as unknown[]).filter((x): x is string => typeof x === 'string') : [];
    setImages(saved.length ? saved : s?.image_path ? [s.image_path] : []);
    setOnHome(s?.config.show_on_home === true);
  };

  const load = useCallback(async () => {
    if (!storeId) return;
    setLoading(true); setError(null); setNotice(null);
    const { data, error: err } = await supabase.from('homepage_sections').select('*').eq('store_id', storeId).order('sort_order').order('created_at');
    if (err) setError(errorMessage(err));
    const all = (data ?? []) as HomepageSection[];
    const mine = all.filter((s) => s.type === 'text' && page.match.test((s.title ?? '').trim()));
    setCount(all.length);
    fill(mine.find((s) => s.status === 'published') ?? mine[0] ?? null);
    setLoading(false);
  }, [storeId, page]);

  useEffect(() => { load(); }, [load]);

  async function save(status: 'draft' | 'published') {
    if (!storeId) return;
    setSaving(true); setError(null); setNotice(null);
    const values = {
      body: body.trim() || null, image_path: images[0] ?? null, image_alt: images.length ? page.title : null, status,
      config: { ...(section?.config ?? {}), show_on_home: kind === 'about' && onHome, images: many ? images : undefined },
    };
    const table = supabase.from('homepage_sections');
    const { data, error: err } = section
      ? await table.update(values).eq('id', section.id).select('*').single()
      : await table.insert({ ...values, store_id: storeId, type: 'text', title: page.title, sort_order: count }).select('*').single();
    setSaving(false);
    if (err) { setError(errorMessage(err)); return; }
    if (!section) setCount(count + 1);
    fill(data as HomepageSection);
    setNotice(status === 'published' ? 'Saved. It is now on your website.' : 'Hidden from your website.');
  }

  if (loading) return <PageLoader />;
  const live = section?.status === 'published';
  const dis = readOnly || saving;

  return (
    <div className="max-w-2xl">
      <PageHeader title={page.title} description={page.help} actions={<Link to="/dashboard/preview" className="btn-outline">Preview</Link>} />
      <div className="mb-6 space-y-3 empty:hidden">
        {error && <Alert>{error}</Alert>}
        {notice && <Alert kind="success">{notice}</Alert>}
      </div>
      <div className="card space-y-5 p-5">
        <p className="text-sm font-semibold">{live ? 'Status: Live' : 'Status: Not on your website yet'}</p>
        <div>
          <label htmlFor="cp-body" className="label">{page.textLabel}</label>
          <textarea id="cp-body" rows={6} maxLength={4000} className="input" value={body} disabled={dis} onChange={(e) => setBody(e.target.value)} />
        </div>
        <div>
          <p className="label">{page.imageLabel}{many ? ' (up to 12, shown in this order)' : ''}</p>
          <ul className="mb-3 space-y-3 empty:hidden">
            {images.map((path, i) => (
              <li key={path} className="flex flex-wrap items-center gap-3">
                <img src={publicMediaUrl(path) ?? ''} alt={`${page.title} ${i + 1}`} className="max-h-40 w-auto max-w-full border border-sand-200 object-contain" />
                {many && i > 0 && <button type="button" className="btn-quiet" disabled={dis} onClick={() => setImages(images.map((p, n) => (n === i - 1 ? images[i] : n === i ? images[i - 1] : p)))}>Move up</button>}
                <button type="button" className="btn-quiet" disabled={dis} onClick={() => setImages(images.filter((p) => p !== path))}>Remove</button>
              </li>
            ))}
          </ul>
          <button type="button" className="btn-outline" disabled={dis || images.length >= (many ? 12 : Infinity)} onClick={() => setPicking(true)}>
            {many ? 'Add photo' : images.length ? 'Change image' : 'Choose image'}
          </button>
        </div>
        {kind === 'about' && (
          <fieldset className="space-y-2">
            <legend className="label">Where should it show?</legend>
            <label className="flex items-center gap-3 text-sm">
              <input type="radio" name="where" className="h-4 w-4 accent-black" checked={!onHome} disabled={dis} onChange={() => setOnHome(false)} />
              About us page only
            </label>
            <label className="flex items-center gap-3 text-sm">
              <input type="radio" name="where" className="h-4 w-4 accent-black" checked={onHome} disabled={dis} onChange={() => setOnHome(true)} />
              About us page and homepage
            </label>
          </fieldset>
        )}
        {!readOnly && (
          <div className="flex gap-2">
            <button type="button" className="btn-primary" disabled={saving} onClick={() => save('published')}>{saving && <Spinner />} Save and publish</button>
            {live && <button type="button" className="btn-quiet" disabled={saving} onClick={() => save('draft')}>Hide from website</button>}
          </div>
        )}
      </div>
      {picking && storeId && <MediaPicker storeId={storeId} kind="image" onClose={() => setPicking(false)} 
        onSelect={(a: MediaAsset) => add([a.storage_path])} onUploadMany={many ? (list) => add(list.map((a) => a.storage_path)) : undefined} />}
    </div>
  );
}
