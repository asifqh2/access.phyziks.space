'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Edit, Plus, Trash2, X } from 'lucide-react';

interface PromoCode {
  id: string;
  code: string;
  discountPercent: number;
  expiresAt: string | null;
  maxRedemptions: number | null;
  redemptionCount: number;
  isActive: boolean;
  planIds: string[];
}

interface PlanOption {
  id: string;
  name: string;
  pricePaise: number;
  currency: string;
  isActive: boolean;
}

interface PromoForm {
  code: string;
  discountPercent: string;
  expiresAt: string;
  maxRedemptions: string;
  planIds: string[];
}

const EMPTY_FORM: PromoForm = {
  code: '',
  discountPercent: '',
  expiresAt: '',
  maxRedemptions: '',
  planIds: [],
};

async function readApiResponse<T extends { error?: string }>(response: Response): Promise<T> {
  const text = await response.text();
  if (!text.trim()) {
    throw new Error(`The server returned an empty response (${response.status} ${response.statusText}).`);
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`The server returned an invalid response (${response.status}).`);
  }
}

export default function PromoCodesTab() {
  const [promos, setPromos] = useState<PromoCode[]>([]);
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<PromoCode | null>(null);
  const [form, setForm] = useState<PromoForm>(EMPTY_FORM);
  const [error, setError] = useState('');
  const initializedPlanSelection = useRef(false);

  const loadPromos = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/admin/promos');
      const data = await readApiResponse<{ promos?: PromoCode[]; plans?: PlanOption[]; error?: string }>(response);
      if (!response.ok || !Array.isArray(data.promos) || !Array.isArray(data.plans)) {
        throw new Error(data.error ?? 'Unable to load promo codes.');
      }
      setError('');
      setLoadFailed(false);
      setPromos(data.promos);
      setPlans(data.plans);
      if (!initializedPlanSelection.current) {
        initializedPlanSelection.current = true;
        setForm((current) => current.planIds.length > 0
          ? current
          : { ...current, planIds: data.plans?.map((plan) => plan.id) ?? [] });
      }
    } catch (err) {
      setLoadFailed(true);
      setError(err instanceof Error ? err.message : 'Unable to load promo codes.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadPromos(); }, [loadPromos]);

  function startEdit(promo: PromoCode) {
    setEditing(promo);
    setForm({
      code: promo.code,
      discountPercent: String(promo.discountPercent),
      expiresAt: promo.expiresAt ? new Date(promo.expiresAt).toISOString().slice(0, 10) : '',
      maxRedemptions: promo.maxRedemptions == null ? '' : String(promo.maxRedemptions),
      planIds: promo.planIds,
    });
    setError('');
  }

  function cancelEdit() {
    setEditing(null);
    setForm({ ...EMPTY_FORM, planIds: plans.map((plan) => plan.id) });
    setError('');
  }

  async function savePromo(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const response = await fetch(editing ? `/api/admin/promos/${editing.id}` : '/api/admin/promos', {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: form.code,
          discountPercent: Number(form.discountPercent),
          expiresAt: form.expiresAt || null,
          maxRedemptions: form.maxRedemptions ? Number(form.maxRedemptions) : null,
          planIds: form.planIds,
        }),
      });
      const data = await readApiResponse<{ error?: string }>(response);
      if (!response.ok) throw new Error(data.error ?? 'Unable to save promo code.');
      cancelEdit();
      await loadPromos();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save promo code.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(promo: PromoCode) {
    setError('');
    try {
      const response = await fetch(`/api/admin/promos/${promo.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !promo.isActive }),
      });
      const data = await readApiResponse<{ error?: string }>(response);
      if (!response.ok) throw new Error(data.error ?? 'Unable to update promo code.');
      await loadPromos();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update promo code.');
    }
  }

  function togglePlan(planId: string) {
    setForm((current) => ({
      ...current,
      planIds: current.planIds.includes(planId)
        ? current.planIds.filter((selectedId) => selectedId !== planId)
        : [...current.planIds, planId],
    }));
  }

  async function deletePromo(promo: PromoCode) {
    if (!window.confirm(`Delete promo code ${promo.code}? Existing order records will retain the code and discount.`)) return;
    setError('');
    try {
      const response = await fetch(`/api/admin/promos/${promo.id}`, { method: 'DELETE' });
      const data = await readApiResponse<{ error?: string }>(response);
      if (!response.ok) throw new Error(data.error ?? 'Unable to delete promo code.');
      await loadPromos();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete promo code.');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-gray-900">Promo Codes</h2>
        <p className="mt-1 text-sm text-gray-500">Choose which paid plan cards each code applies to. New codes start with all cards selected. Uses are counted when checkout orders are created.</p>
      </div>

      <form onSubmit={savePromo} className="rounded-xl border bg-white p-4">
        <h3 className="mb-3 text-sm font-bold text-gray-800">{editing ? `Edit ${editing.code}` : 'Create promo code'}</h3>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs font-semibold text-gray-600">
            Code
            <input
              required
              minLength={3}
              maxLength={30}
              value={form.code}
              onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase() })}
              placeholder="WELCOME10"
              className="mt-1 w-full rounded-lg border px-3 py-2 text-sm text-gray-900"
            />
          </label>
          <label className="text-xs font-semibold text-gray-600">
            Discount (%)
            <input
              required
              type="number"
              min="1"
              max="100"
              step="1"
              value={form.discountPercent}
              onChange={(event) => setForm({ ...form, discountPercent: event.target.value })}
              placeholder="10"
              className="mt-1 w-full rounded-lg border px-3 py-2 text-sm text-gray-900"
            />
          </label>
          <label className="text-xs font-semibold text-gray-600">
            Expires (optional)
            <input
              type="date"
              value={form.expiresAt}
              onChange={(event) => setForm({ ...form, expiresAt: event.target.value })}
              className="mt-1 w-full rounded-lg border px-3 py-2 text-sm text-gray-900"
            />
          </label>
          <label className="text-xs font-semibold text-gray-600">
            Max checkouts (optional)
            <input
              type="number"
              min="1"
              step="1"
              value={form.maxRedemptions}
              onChange={(event) => setForm({ ...form, maxRedemptions: event.target.value })}
              placeholder="Unlimited"
              className="mt-1 w-full rounded-lg border px-3 py-2 text-sm text-gray-900"
            />
          </label>
        </div>
        <fieldset className="mt-4 rounded-lg border p-3">
          <legend className="px-1 text-xs font-semibold text-gray-600">Applicable plan cards</legend>
          {loading ? (
            <p className="text-sm text-gray-500">Loading paid plan cards…</p>
          ) : loadFailed ? (
            <p className="text-sm text-red-600">Unable to load plan cards. See the error above.</p>
          ) : plans.length === 0 ? (
            <p className="text-sm text-gray-500">No paid plan cards are available.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {plans.map((plan) => (
                <label key={plan.id} className="flex items-center gap-2 rounded-md border p-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={form.planIds.includes(plan.id)}
                    onChange={() => togglePlan(plan.id)}
                    className="h-4 w-4 rounded border-gray-300 text-indigo-600"
                  />
                  <span>{plan.name}{plan.isActive ? '' : ' (inactive)'}</span>
                </label>
              ))}
            </div>
          )}
          {form.planIds.length === 0 && plans.length > 0 && (
            <p className="mt-2 text-sm text-red-600">Select at least one plan card.</p>
          )}
        </fieldset>
        {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
        <div className="mt-4 flex gap-2">
          <button type="submit" disabled={saving || loading || plans.length === 0 || form.planIds.length === 0} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">
            <Plus className="h-4 w-4" /> {saving ? 'Saving…' : editing ? 'Save changes' : 'Create code'}
          </button>
          {editing && (
            <button type="button" onClick={cancelEdit} className="inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm text-gray-600">
              <X className="h-4 w-4" /> Cancel
            </button>
          )}
        </div>
      </form>

      {loading ? (
        <div className="py-12 text-center text-gray-400">Loading promo codes…</div>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-white">
          <table className="w-full text-sm">
            <thead className="border-b bg-gray-50 text-left text-xs uppercase text-gray-500">
              <tr>
                <th className="px-4 py-3">Code</th>
                <th className="px-4 py-3">Plan cards</th>
                <th className="px-4 py-3">Discount</th>
                <th className="px-4 py-3">Uses</th>
                <th className="px-4 py-3">Expires</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {promos.map((promo) => (
                <tr key={promo.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-mono font-semibold text-gray-900">{promo.code}</td>
                  <td className="px-4 py-3">{promo.planIds.map((id) => plans.find((plan) => plan.id === id)?.name ?? id).join(', ')}</td>
                  <td className="px-4 py-3">{promo.discountPercent}%</td>
                  <td className="px-4 py-3">{promo.redemptionCount}{promo.maxRedemptions == null ? ' / unlimited' : ` / ${promo.maxRedemptions}`}</td>
                  <td className="px-4 py-3">{promo.expiresAt ? new Date(promo.expiresAt).toLocaleDateString() : 'Never'}</td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => toggleActive(promo)}
                      className={`rounded-full px-2.5 py-1 text-xs font-semibold ${promo.isActive ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-600'}`}
                    >
                      {promo.isActive ? 'Active' : 'Inactive'}
                    </button>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      <button type="button" onClick={() => startEdit(promo)} title="Edit promo code" aria-label="Edit promo code" className="rounded p-1.5 text-indigo-600 hover:bg-indigo-50">
                        <Edit className="h-4 w-4" />
                      </button>
                      <button type="button" onClick={() => deletePromo(promo)} title="Delete promo code" aria-label="Delete promo code" className="rounded p-1.5 text-red-600 hover:bg-red-50">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {promos.length === 0 && (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-gray-400">No promo codes created yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
