import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { errorMessage } from '@/lib/format';
import { Alert, Spinner } from '@/components/ui';

const TABLES = ['store_settings', 'site_settings', 'products', 'product_variants', 'product_images', 'orders', 'order_items',
  'homepage_sections', 'lookbooks', 'lookbook_photos', 'videos', 'media_assets'];

/** Owner only. Wipes a store's products, orders and website content. The database checks the owner again. */
export default function ResetStore({ storeId, name, onDone }: { storeId: string; name: string; onDone: () => void }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState<'backup' | 'reset' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function backup() {
    setBusy('backup'); setError(null); setNotice(null);
    try {
      const out: Record<string, unknown[]> = {};
      for (const table of ['stores', ...TABLES]) {
        const rows: unknown[] = [];
        // Read in pages: the database returns at most 1,000 rows at a time.
        for (let from = 0; ; from += 1000) {
          const { data, error: err } = await supabase.from(table).select('*').eq(table === 'stores' ? 'id' : 'store_id', storeId).range(from, from + 999);
          if (err) throw err;
          rows.push(...(data ?? []));
          if ((data ?? []).length < 1000) break;
        }
        out[table] = rows;
      }
      const url = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url; a.download = `${name.replace(/[^a-z0-9]+/gi, '-')}-backup.json`; a.click();
      URL.revokeObjectURL(url);
      setNotice('Backup downloaded.');
    } catch (e) { setError(errorMessage(e)); }
    setBusy(null);
  }

  async function reset() {
    setBusy('reset'); setError(null); setNotice(null);
    const { error: err } = await supabase.rpc('owner_reset_store', { p_store_id: storeId, p_confirm: typed });
    setBusy(null);
    if (err) { setError(errorMessage(err)); return; }
    setTyped('');
    setNotice('This store is reset and ready to start again.');
    onDone();
  }

  return (
    <div className="card space-y-4 border-red-800 p-5">
      {error && <Alert>{error}</Alert>}
      {notice && <Alert kind="success">{notice}</Alert>}
      <p className="text-sm">Permanently removes all products, stock, <strong>orders</strong>, homepage sections, About us, Size chart, lookbooks, videos, media library, logo, banner, colors, fonts, contact details and shipping and payment settings. <strong>This can’t be undone.</strong></p>
      <p className="text-sm text-sand-500">Kept: the store name, Store ID, package and the people who manage it.</p>
      <button type="button" className="btn-outline" disabled={busy !== null} onClick={backup}>{busy === 'backup' && <Spinner />} Download backup first</button>
      <div>
        <label htmlFor="reset-name" className="label">Type <strong>{name}</strong> to confirm</label>
        <input id="reset-name" className="input" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
      </div>
      <button type="button" className="btn-primary" disabled={busy !== null || typed !== name} onClick={reset}>{busy === 'reset' && <Spinner />} Reset everything</button>
    </div>
  );
}
