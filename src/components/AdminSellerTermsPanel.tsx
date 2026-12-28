import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  History,
  Loader2,
  Plus,
  Rocket,
  Save,
  Search,
  ShieldCheck,
} from 'lucide-react';
import {
  adminBootstrapInitialSellerTerms,
  adminPublishSellerTermsVersion,
  adminSaveSellerTermsDraft,
  DEFAULT_SELLER_TERMS_DOC,
  DEFAULT_SELLER_TERMS_SECTIONS,
  hasSellerAcceptedLatestTerms,
  SELLER_TERMS_HEADER_TITLE,
  SELLER_TERMS_INTRO,
  subscribeToAllSellerTermsAcceptancesAdmin,
  subscribeToAllSellerTermsVersions,
  subscribeToPublishedSellerTerms,
} from '../lib/sellerLegal';
import { subscribeToAllStoresAdmin } from '../lib/marketplace';
import type {
  MarketplaceStore,
  SellerTermsAcceptance,
  SellerTermsSectionItem,
  SellerTermsVersion,
} from '../types';

interface AdminSellerTermsPanelProps {
  adminUid: string;
  onNotify: (text: string, tone?: 'success' | 'error') => void;
}

function formatMs(ms?: number | null): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleString('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function AdminSellerTermsPanel({ adminUid, onNotify }: AdminSellerTermsPanelProps) {
  const [publishedTerms, setPublishedTerms] = useState<SellerTermsVersion>(DEFAULT_SELLER_TERMS_DOC);
  const [versions, setVersions] = useState<SellerTermsVersion[]>([]);
  const [acceptances, setAcceptances] = useState<SellerTermsAcceptance[]>([]);
  const [stores, setStores] = useState<MarketplaceStore[]>([]);
  const [loading, setLoading] = useState(true);
  const [subTab, setSubTab] = useState<'published' | 'editor' | 'audit'>('published');

  // Draft Editor State
  const [editingDraftId, setEditingDraftId] = useState<string>('');
  const [versionInput, setVersionInput] = useState('1.1');
  const [effectiveDateInput, setEffectiveDateInput] = useState(
    new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
  );
  const [summaryInput, setSummaryInput] = useState('');
  const [sectionsDraft, setSectionsDraft] = useState<SellerTermsSectionItem[]>(
    DEFAULT_SELLER_TERMS_SECTIONS
  );
  const [savingDraft, setSavingDraft] = useState(false);
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [bootstrapping, setBootstrapping] = useState(false);

  // Audit Filter
  const [auditSearch, setAuditSearch] = useState('');
  const [auditFilter, setAuditFilter] = useState<'all' | 'pending_reacceptance' | 'compliant'>('all');

  useEffect(() => {
    setLoading(true);
    const unsubPub = subscribeToPublishedSellerTerms((t) => setPublishedTerms(t));
    const unsubVers = subscribeToAllSellerTermsVersions((v) => {
      setVersions(v);
      setLoading(false);
    });
    const unsubAcc = subscribeToAllSellerTermsAcceptancesAdmin((a) => setAcceptances(a));
    const unsubStores = subscribeToAllStoresAdmin((s) => setStores(s));
    const t = setTimeout(() => setLoading(false), 1200);
    return () => {
      clearTimeout(t);
      unsubPub();
      unsubVers();
      unsubAcc();
      unsubStores();
    };
  }, []);

  const acceptancesBySeller = useMemo(() => {
    const map = new Map<string, SellerTermsAcceptance[]>();
    for (const acc of acceptances) {
      const list = map.get(acc.sellerUid) || [];
      list.push(acc);
      map.set(acc.sellerUid, list);
    }
    return map;
  }, [acceptances]);

  const complianceRows = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return stores
      .map((store) => {
        const sellerAccs = acceptancesBySeller.get(store.ownerUid) || [];
        const compliant = hasSellerAcceptedLatestTerms({
          store,
          acceptances: sellerAccs,
          publishedTerms,
        });
        const latestAcc = sellerAccs[0] || null;
        return { store, compliant, latestAcc, sellerAccs };
      })
      .filter(({ store, compliant }) => {
        if (auditFilter === 'pending_reacceptance' && compliant) return false;
        if (auditFilter === 'compliant' && !compliant) return false;
        if (!q) return true;
        return (
          store.name.toLowerCase().includes(q) ||
          store.ownerName.toLowerCase().includes(q) ||
          store.ownerEmail.toLowerCase().includes(q)
        );
      });
  }, [stores, acceptancesBySeller, publishedTerms, auditSearch, auditFilter]);

  const pendingCount = useMemo(
    () =>
      stores.filter(
        (store) =>
          !hasSellerAcceptedLatestTerms({
            store,
            acceptances: acceptancesBySeller.get(store.ownerUid) || [],
            publishedTerms,
          })
      ).length,
    [stores, acceptancesBySeller, publishedTerms]
  );

  const handleBootstrapV1 = async () => {
    setBootstrapping(true);
    try {
      await adminBootstrapInitialSellerTerms(adminUid);
      onNotify('Published initial Bailen Food Hub Seller Terms v1.0 to Firestore.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to publish initial terms.', 'error');
    } finally {
      setBootstrapping(false);
    }
  };

  const handleLoadDraftForEdit = (v: SellerTermsVersion) => {
    setEditingDraftId(v.status === 'draft' ? v.versionId : '');
    setVersionInput(v.status === 'draft' ? v.version : '');
    setEffectiveDateInput(v.effectiveDate);
    setSummaryInput(v.status === 'draft' ? v.summaryOfChanges : '');
    setSectionsDraft(JSON.parse(JSON.stringify(v.sections)) as SellerTermsSectionItem[]);
    setSubTab('editor');
  };

  const handleSaveDraft = async (e: FormEvent) => {
    e.preventDefault();
    setSavingDraft(true);
    try {
      const id = await adminSaveSellerTermsDraft({
        adminUid,
        existingVersionId: editingDraftId || undefined,
        version: versionInput,
        effectiveDate: effectiveDateInput,
        title: SELLER_TERMS_HEADER_TITLE,
        summaryOfChanges: summaryInput,
        introParagraphs: SELLER_TERMS_INTRO,
        sections: sectionsDraft,
      });
      setEditingDraftId(id);
      onNotify(`Saved Seller Terms v${versionInput} draft. Click Publish to enforce live.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save draft.', 'error');
    } finally {
      setSavingDraft(false);
    }
  };

  const handlePublishVersion = async (v: SellerTermsVersion) => {
    setPublishingId(v.versionId);
    try {
      const currentPublished = versions.find((item) => item.status === 'published');
      await adminPublishSellerTermsVersion({
        adminUid,
        versionId: v.versionId,
        currentPublishedVersionId: currentPublished?.versionId || null,
      });
      if (editingDraftId === v.versionId) setEditingDraftId('');
      onNotify(
        `Seller Terms v${v.version} is now Published! New sellers and existing stores will see the updated terms.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to publish Seller Terms.', 'error');
    } finally {
      setPublishingId(null);
    }
  };

  const updateSectionText = (idx: number, blockIdx: number, value: string) => {
    setSectionsDraft((prev) =>
      prev.map((sec, sIdx) => {
        if (sIdx !== idx) return sec;
        return {
          ...sec,
          blocks: sec.blocks.map((blk, bIdx) => {
            if (bIdx !== blockIdx) return blk;
            if (blk.type === 'paragraph') {
              return { type: 'paragraph', text: value };
            }
            return {
              type: 'bullets',
              items: value
                .split('\n')
                .map((line) => line.trim())
                .filter(Boolean),
            };
          }),
        };
      })
    );
  };

  if (loading) {
    return (
      <div className="py-12 flex items-center justify-center gap-2 text-xs text-zinc-400">
        <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
        Loading Seller Terms &amp; Legal Audit...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-serif text-xl sm:text-2xl font-bold text-white flex items-center gap-2">
            <FileText className="w-5 h-5 text-amber-400" />
            <span>Seller Terms &amp; Legal Compliance</span>
          </h2>
          <p className="text-xs text-zinc-400 mt-1">
            Manage published Seller Terms versions, publish amendments without altering prior audit
            logs, and track every seller&apos;s legal acceptance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="px-3 py-1.5 rounded-xl bg-emerald-950/50 border border-emerald-500/35 text-xs font-bold text-emerald-300">
            Live Version: v{publishedTerms.version} ({publishedTerms.effectiveDate})
          </span>
          {versions.length === 0 && (
            <button
              type="button"
              disabled={bootstrapping}
              onClick={() => void handleBootstrapV1()}
              className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold flex items-center gap-1.5"
            >
              {bootstrapping ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Rocket className="w-3.5 h-3.5" />}
              <span>Publish Initial v1.0 Record</span>
            </button>
          )}
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 border-b border-zinc-800">
        {(
          [
            ['published', `Versions & Live Policy (${versions.length || 1})`, FileText],
            ['editor', editingDraftId ? 'Edit Draft Version' : 'Draft New Version', Plus],
            ['audit', `Seller Acceptance Audit (${acceptances.length})`, ShieldCheck],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSubTab(key)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 transition-colors ${
              subTab === key
                ? 'bg-[#991B1B] text-white'
                : 'bg-zinc-900 text-zinc-400 hover:text-white border border-zinc-800'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span>{label}</span>
            {key === 'audit' && pendingCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-zinc-950 text-[10px] font-bold">
                {pendingCount}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* TAB 1: VERSIONS & PUBLISHED DOCUMENT */}
      {subTab === 'published' && (
        <div className="grid lg:grid-cols-3 gap-5">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-amber-400" />
                Version History
              </h3>
              <button
                type="button"
                onClick={() => handleLoadDraftForEdit(publishedTerms)}
                className="text-[11px] font-semibold text-amber-400 hover:underline"
              >
                + New Version
              </button>
            </div>

            {versions.length === 0 ? (
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 text-xs text-zinc-400 space-y-2">
                <p className="font-semibold text-zinc-200">Built-in Default v1.0 Active</p>
                <p>
                  No custom override document is stored in Firestore yet. Click &quot;Publish Initial
                  v1.0 Record&quot; above if you wish to materialize v1.0 in Firestore before
                  drafting v1.1.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {versions.map((v) => (
                  <div
                    key={v.versionId}
                    className={`rounded-xl border p-3.5 space-y-2 ${
                      v.status === 'published'
                        ? 'border-emerald-500/40 bg-emerald-950/20'
                        : v.status === 'draft'
                        ? 'border-amber-500/40 bg-amber-950/15'
                        : 'border-zinc-800 bg-zinc-950/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-white">v{v.version}</span>
                      <span
                        className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                          v.status === 'published'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : v.status === 'draft'
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-zinc-800 text-zinc-400'
                        }`}
                      >
                        {v.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400">Effective: {v.effectiveDate}</p>
                    {v.summaryOfChanges && (
                      <p className="text-[11px] text-zinc-300">{v.summaryOfChanges}</p>
                    )}
                    <div className="flex flex-wrap gap-2 pt-1">
                      {v.status === 'draft' && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleLoadDraftForEdit(v)}
                            className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[11px] font-semibold text-zinc-200"
                          >
                            Edit Draft
                          </button>
                          <button
                            type="button"
                            disabled={publishingId === v.versionId}
                            onClick={() => void handlePublishVersion(v)}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[11px] font-bold text-white flex items-center gap-1"
                          >
                            {publishingId === v.versionId && (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            )}
                            Publish Live
                          </button>
                        </>
                      )}
                      {v.status !== 'draft' && (
                        <button
                          type="button"
                          onClick={() => handleLoadDraftForEdit(v)}
                          className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[11px] font-semibold text-amber-300"
                        >
                          Clone as New Draft
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-2 rounded-2xl border border-zinc-800 bg-zinc-950/70 p-5 space-y-4 max-h-[680px] overflow-y-auto">
            <div className="border-b border-zinc-800 pb-3">
              <h3 className="text-base font-bold text-white">{publishedTerms.title}</h3>
              <p className="text-xs text-amber-300 mt-0.5">
                Version {publishedTerms.version} · Effective Date: {publishedTerms.effectiveDate}
              </p>
            </div>

            {publishedTerms.introParagraphs.map((p, idx) => (
              <p key={idx} className="text-xs text-zinc-300 leading-relaxed">
                {p}
              </p>
            ))}

            <div className="space-y-4 pt-2">
              {publishedTerms.sections.map((sec) => (
                <div key={sec.number} className="space-y-1.5">
                  <h4 className="text-xs font-bold text-amber-300">{sec.heading}</h4>
                  {sec.blocks.map((blk, bIdx) =>
                    blk.type === 'paragraph' ? (
                      <p key={bIdx} className="text-xs text-zinc-300 leading-relaxed">
                        {blk.text}
                      </p>
                    ) : (
                      <ul key={bIdx} className="list-disc pl-5 space-y-1 text-xs text-zinc-300">
                        {blk.items.map((item, iIdx) => (
                          <li key={iIdx}>{item}</li>
                        ))}
                      </ul>
                    )
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: DRAFT NEW VERSION EDITOR */}
      {subTab === 'editor' && (
        <form
          onSubmit={(e) => void handleSaveDraft(e)}
          className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-5 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-white">
                {editingDraftId ? 'Edit Draft Seller Terms' : 'Create New Seller Terms Version'}
              </h3>
              <p className="text-[11px] text-zinc-400">
                Publishing a new version automatically preserves all previous versions and requires
                existing sellers to accept the updated terms.
              </p>
            </div>
            {editingDraftId && (
              <button
                type="button"
                onClick={() => {
                  setEditingDraftId('');
                  setVersionInput('');
                  setSummaryInput('');
                }}
                className="text-xs text-zinc-400 hover:text-white underline"
              >
                Start Fresh Draft
              </button>
            )}
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1">
                Version Number *
              </label>
              <input
                type="text"
                required
                value={versionInput}
                onChange={(e) => setVersionInput(e.target.value)}
                placeholder="e.g. 1.1"
                className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1">
                Effective Date *
              </label>
              <input
                type="text"
                required
                value={effectiveDateInput}
                onChange={(e) => setEffectiveDateInput(e.target.value)}
                placeholder="e.g. January 15, 2027"
                className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1">
                Summary of Changes
              </label>
              <input
                type="text"
                value={summaryInput}
                onChange={(e) => setSummaryInput(e.target.value)}
                placeholder="What changed in this update?"
                className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white"
              />
            </div>
          </div>

          <div className="space-y-3 max-h-[460px] overflow-y-auto pr-1">
            {sectionsDraft.map((sec, sIdx) => (
              <div key={sec.number} className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-3.5 space-y-2">
                <input
                  type="text"
                  value={sec.heading}
                  onChange={(e) =>
                    setSectionsDraft((prev) =>
                      prev.map((item, idx) =>
                        idx === sIdx ? { ...item, heading: e.target.value } : item
                      )
                    )
                  }
                  className="w-full px-3 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-bold text-amber-300"
                />
                {sec.blocks.map((blk, bIdx) => (
                  <textarea
                    key={bIdx}
                    rows={blk.type === 'bullets' ? Math.max(2, blk.items.length) : 2}
                    value={blk.type === 'paragraph' ? blk.text : blk.items.join('\n')}
                    onChange={(e) => updateSectionText(sIdx, bIdx, e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
                  />
                ))}
              </div>
            ))}
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-zinc-800">
            <button
              type="submit"
              disabled={savingDraft}
              className="px-4 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
            >
              {savingDraft ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>{editingDraftId ? 'Update Draft' : 'Save New Draft Version'}</span>
            </button>
          </div>
        </form>
      )}

      {/* TAB 3: SELLER ACCEPTANCE AUDIT TABLE */}
      {subTab === 'audit' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {(
                [
                  ['all', `All Stores (${stores.length})`],
                  ['compliant', `Accepted v${publishedTerms.version} (${stores.length - pendingCount})`],
                  ['pending_reacceptance', `Pending Re-Acceptance (${pendingCount})`],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setAuditFilter(k)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    auditFilter === k
                      ? 'bg-[#991B1B] text-white'
                      : 'bg-zinc-900 text-zinc-400 hover:text-white border border-zinc-800'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Search store or owner..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white"
              />
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-zinc-800 bg-zinc-950/60">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-zinc-800 bg-zinc-950 text-[10px] uppercase tracking-wider text-zinc-400">
                  <th className="py-3 px-4">Store &amp; Owner</th>
                  <th className="py-3 px-4">Accepted Version</th>
                  <th className="py-3 px-4">Platform &amp; Source</th>
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Compliance vs v{publishedTerms.version}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {complianceRows.map(({ store, compliant, latestAcc }) => (
                  <tr key={store.storeId} className="hover:bg-zinc-900/40">
                    <td className="py-3 px-4">
                      <p className="font-bold text-white">{store.name}</p>
                      <p className="text-[11px] text-zinc-400">
                        {store.ownerName} · {store.ownerEmail}
                      </p>
                    </td>
                    <td className="py-3 px-4 font-mono text-zinc-200">
                      {latestAcc?.termsVersion || store.acceptedTermsVersion || 'Legacy Pre-v1.0'}
                    </td>
                    <td className="py-3 px-4 text-zinc-300">
                      {latestAcc ? `${latestAcc.platform} · ${latestAcc.source}` : 'Store Record'}
                    </td>
                    <td className="py-3 px-4 text-zinc-400 whitespace-nowrap">
                      {formatMs(latestAcc?.acceptedAtMs)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {compliant ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-emerald-950/70 border border-emerald-500/35 text-emerald-300 text-[11px] font-bold">
                          <CheckCircle2 className="w-3 h-3" />
                          Compliant
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-amber-950/70 border border-amber-500/40 text-amber-300 text-[11px] font-bold">
                          {store.approvalStatus === 'SUSPENDED' ? (
                            <AlertTriangle className="w-3 h-3" />
                          ) : (
                            <Clock className="w-3 h-3" />
                          )}
                          Pending Re-Acceptance
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
