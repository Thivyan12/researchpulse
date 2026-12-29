import React, { useEffect, useState, useCallback, useMemo } from "react";
import { Link } from "react-router-dom";
import {
    Plus,
    Search,
    RefreshCw,
    Radio,
    Mail,
    Globe,
    Calendar,
    Pencil,
    Power,
    Trash2,
    Loader2,
    AlertTriangle,
    CheckCircle2,
    X,
    ArrowRight
} from "lucide-react";
import { api } from "../api/client";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function extractDomain(email) {
    if (!email || !email.includes("@")) return null;
    return email.split("@")[1];
}

function formatDateTime(iso) {
    if (!iso) return "Never fetched";
    return new Date(iso).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
    });
}

export default function SourcesPage() {
    const [sources, setSources] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [search, setSearch] = useState("");
    const [banner, setBanner] = useState(null);

    // Add / Edit modal state
    const [modalOpen, setModalOpen] = useState(false);
    const [editingSource, setEditingSource] = useState(null);
    const [formName, setFormName] = useState("");
    const [formEmail, setFormEmail] = useState("");
    const [formError, setFormError] = useState(null);
    const [saving, setSaving] = useState(false);

    // Toggle / Delete state
    const [togglingId, setTogglingId] = useState(null);
    const [deleteTarget, setDeleteTarget] = useState(null);
    const [deleting, setDeleting] = useState(false);

    const loadSources = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await api.getResources();
            setSources(res.resources || []);
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadSources();
    }, [loadSources]);

    const filteredSources = useMemo(() => {
        const term = search.trim().toLowerCase();
        if (!term) return sources;
        return sources.filter(
            (src) =>
                src.name.toLowerCase().includes(term) ||
                src.sourceEmail.toLowerCase().includes(term)
        );
    }, [sources, search]);

    const openAddModal = () => {
        setEditingSource(null);
        setFormName("");
        setFormEmail("");
        setFormError(null);
        setModalOpen(true);
    };

    const openEditModal = (src) => {
        setEditingSource(src);
        setFormName(src.name);
        setFormEmail(src.sourceEmail);
        setFormError(null);
        setModalOpen(true);
    };

    const closeModal = () => {
        if (saving) return;
        setModalOpen(false);
        setEditingSource(null);
        setFormError(null);
    };

    const handleSubmitForm = async (e) => {
        e.preventDefault();
        setFormError(null);

        const trimmedName = formName.trim();
        const trimmedEmail = formEmail.trim().toLowerCase();

        if (!trimmedName) {
            setFormError("Source name is required.");
            return;
        }

        if (!trimmedEmail || !EMAIL_PATTERN.test(trimmedEmail)) {
            setFormError("Please enter a valid newsletter sender email address.");
            return;
        }

        // Client-side duplicate check
        const duplicate = sources.find(
            (s) =>
                s.sourceEmail.toLowerCase() === trimmedEmail &&
                (!editingSource || s.id !== editingSource.id)
        );
        if (duplicate) {
            setFormError(
                `A source with "${trimmedEmail}" already exists (${duplicate.name}).`
            );
            return;
        }

        setSaving(true);
        try {
            if (editingSource) {
                await api.updateResource(editingSource.id, {
                    name: trimmedName,
                    sourceEmail: trimmedEmail
                });
                setBanner({
                    type: "success",
                    text: `Updated source "${trimmedName}".`
                });
            } else {
                await api.createResource({
                    name: trimmedName,
                    sourceEmail: trimmedEmail
                });
                setBanner({
                    type: "success",
                    text: `Added new newsletter source "${trimmedName}". You can now fetch its issues from Fetch Newsletters.`
                });
            }

            setModalOpen(false);
            setEditingSource(null);
            await loadSources();
        } catch (err) {
            setFormError(err.message);
        } finally {
            setSaving(false);
        }
    };

    const handleToggleActive = async (src) => {
        setTogglingId(src.id);
        setBanner(null);
        try {
            const nextState = !src.isActive;
            await api.updateResource(src.id, { isActive: nextState });
            setBanner({
                type: "success",
                text: nextState
                    ? `Enabled "${src.name}". It is now included when fetching newsletters.`
                    : `Disabled "${src.name}". Historical newsletters and trends remain preserved.`
            });
            await loadSources();
        } catch (err) {
            setBanner({ type: "error", text: err.message });
        } finally {
            setTogglingId(null);
        }
    };

    const handleConfirmDelete = async () => {
        if (!deleteTarget) return;
        setDeleting(true);
        setBanner(null);
        try {
            await api.deleteResource(deleteTarget.id);
            setBanner({
                type: "success",
                text: `Deleted source "${deleteTarget.name}".`
            });
            setDeleteTarget(null);
            await loadSources();
        } catch (err) {
            setBanner({ type: "error", text: err.message });
            setDeleteTarget(null);
        } finally {
            setDeleting(false);
        }
    };

    return (
        <div>
            <div className="page-header">
                <div>
                    <h1 className="page-title">Newsletter Sources</h1>
                    <p className="page-subtitle">
                        Configure and manage the newsletter publications you track across ResearchPulse. Enable or disable sources anytime without losing historical analytics.
                    </p>
                </div>
                <div className="header-actions">
                    <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={loadSources}
                        disabled={loading}
                    >
                        <RefreshCw size={15} className={loading ? "spin" : ""} /> Refresh
                    </button>
                    <button
                        type="button"
                        className="btn btn-primary"
                        onClick={openAddModal}
                    >
                        <Plus size={16} /> Add Source
                    </button>
                </div>
            </div>

            {/* Search Toolbar */}
            <div className="filter-toolbar">
                <div className="search-wrap" style={{ flex: 1, maxWidth: 420 }}>
                    <Search size={15} />
                    <input
                        type="text"
                        className="input-control"
                        style={{ width: "100%" }}
                        placeholder="Search by source name or sender email…"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                    />
                </div>
                <div className="filter-group">
                    <span style={{ fontSize: "0.84rem", color: "#64748b", fontWeight: 500 }}>
                        Showing <strong>{filteredSources.length}</strong> of {sources.length} sources
                    </span>
                    <Link to="/fetch" className="btn btn-secondary btn-sm">
                        Go to Fetch Newsletters <ArrowRight size={14} />
                    </Link>
                </div>
            </div>

            {banner && (
                <div className={`result-banner ${banner.type}`}>
                    <span>{banner.text}</span>
                    <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setBanner(null)}
                        aria-label="Dismiss notification"
                    >
                        <X size={15} />
                    </button>
                </div>
            )}

            {loading ? (
                <div className="loading-panel">
                    <Loader2 size={28} className="spin" color="#2563eb" />
                    <span>Loading newsletter sources…</span>
                </div>
            ) : error ? (
                <div className="empty-state">
                    <AlertTriangle size={28} color="#e11d48" />
                    <h3>Failed to load newsletter sources</h3>
                    <p style={{ fontSize: "0.88rem" }}>{error}</p>
                    <button className="btn btn-primary" onClick={loadSources}>
                        Retry
                    </button>
                </div>
            ) : filteredSources.length === 0 ? (
                <div className="empty-state">
                    <Radio size={32} color="#64748b" />
                    <h3>
                        {sources.length === 0
                            ? "No newsletter sources configured yet"
                            : "No sources match your search"}
                    </h3>
                    <p style={{ fontSize: "0.88rem" }}>
                        {sources.length === 0
                            ? "Add your first newsletter sender to start collecting and analyzing technology trends."
                            : "Try another name or sender email."}
                    </p>
                    {sources.length === 0 && (
                        <button
                            type="button"
                            className="btn btn-primary"
                            onClick={openAddModal}
                            style={{ marginTop: 8 }}
                        >
                            <Plus size={15} /> Add Source
                        </button>
                    )}
                </div>
            ) : (
                <div className="source-manage-grid">
                    {filteredSources.map((src) => {
                        const domain = extractDomain(src.sourceEmail);
                        const isToggling = togglingId === src.id;
                        const hasNewsletters = src.totalNewsletters > 0;

                        return (
                            <article key={src.id} className="card source-manage-card">
                                <div className="source-manage-body">
                                    <div className="source-tab-header">
                                        <div>
                                            <h3 className="source-name">{src.name}</h3>
                                            <div className="source-meta-line">
                                                <Mail size={13} />
                                                <span className="mono">{src.sourceEmail}</span>
                                            </div>
                                            {domain && (
                                                <div className="source-meta-line">
                                                    <Globe size={13} />
                                                    <span>{domain}</span>
                                                </div>
                                            )}
                                        </div>

                                        <span
                                            className={`status-badge ${
                                                src.isActive ? "processed" : "disabled"
                                            }`}
                                        >
                                            {src.isActive ? (
                                                <>
                                                    <CheckCircle2 size={13} /> Active
                                                </>
                                            ) : (
                                                <>Disabled</>
                                            )}
                                        </span>
                                    </div>

                                    <div className="source-kpi-strip">
                                        <div>
                                            <span className="source-kpi-num mono">
                                                {src.totalNewsletters}
                                            </span>
                                            <span className="source-kpi-lbl">Collected</span>
                                        </div>
                                        <div>
                                            <span className="source-kpi-num mono">
                                                {src.processedNewsletters}
                                            </span>
                                            <span className="source-kpi-lbl">Processed</span>
                                        </div>
                                        <div>
                                            <span className="source-kpi-num mono">
                                                {src.uniqueLabels}
                                            </span>
                                            <span className="source-kpi-lbl">Directions</span>
                                        </div>
                                    </div>

                                    <div className="source-meta-line" style={{ marginTop: 4 }}>
                                        <Calendar size={13} />
                                        <span>Last fetched: {formatDateTime(src.lastFetchedAt)}</span>
                                    </div>
                                </div>

                                <div className="newsletter-card-footer">
                                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                                        <button
                                            type="button"
                                            className="btn btn-secondary btn-sm"
                                            onClick={() => openEditModal(src)}
                                        >
                                            <Pencil size={13} /> Edit
                                        </button>

                                        <button
                                            type="button"
                                            className="btn btn-secondary btn-sm"
                                            disabled={isToggling}
                                            onClick={() => handleToggleActive(src)}
                                        >
                                            {isToggling ? (
                                                <Loader2 size={13} className="spin" />
                                            ) : (
                                                <Power size={13} />
                                            )}
                                            {src.isActive ? "Disable" : "Enable"}
                                        </button>
                                    </div>

                                    <button
                                        type="button"
                                        className="btn btn-ghost btn-sm"
                                        style={{ color: "#e11d48" }}
                                        onClick={() => setDeleteTarget(src)}
                                        title={
                                            hasNewsletters
                                                ? "Sources with collected newsletters should be disabled to preserve history"
                                                : "Delete this source"
                                        }
                                    >
                                        <Trash2 size={14} />
                                    </button>
                                </div>
                            </article>
                        );
                    })}
                </div>
            )}

            {/* Add / Edit Source Modal */}
            {modalOpen && (
                <div className="modal-backdrop" onClick={closeModal}>
                    <div
                        className="modal-dialog"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="source-modal-title"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-header">
                            <h2 id="source-modal-title" className="card-title">
                                {editingSource ? "Edit Newsletter Source" : "Add Newsletter Source"}
                            </h2>
                            <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={closeModal}
                                aria-label="Close modal"
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <form onSubmit={handleSubmitForm}>
                            <div className="modal-body">
                                <div className="form-field">
                                    <label className="form-label" htmlFor="source-name-input">
                                        Source Name
                                    </label>
                                    <input
                                        id="source-name-input"
                                        type="text"
                                        className="input-control"
                                        style={{ width: "100%" }}
                                        placeholder="e.g., The Batch, TLDR AI, Import AI"
                                        value={formName}
                                        onChange={(e) => setFormName(e.target.value)}
                                        disabled={saving}
                                        autoFocus
                                    />
                                </div>

                                <div className="form-field">
                                    <label className="form-label" htmlFor="source-email-input">
                                        Sender Email Address
                                    </label>
                                    <input
                                        id="source-email-input"
                                        type="email"
                                        className="input-control"
                                        style={{ width: "100%" }}
                                        placeholder="e.g., newsletter@example.com"
                                        value={formEmail}
                                        onChange={(e) => setFormEmail(e.target.value)}
                                        disabled={saving}
                                    />
                                    <p className="form-hint">
                                        Must match the exact sender email address used by the newsletter in your inbox.
                                    </p>
                                </div>

                                {formError && (
                                    <div className="form-error" role="alert">
                                        <AlertTriangle size={15} />
                                        <span>{formError}</span>
                                    </div>
                                )}
                            </div>

                            <div className="modal-footer">
                                <button
                                    type="button"
                                    className="btn btn-secondary"
                                    onClick={closeModal}
                                    disabled={saving}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className="btn btn-primary"
                                    disabled={saving}
                                >
                                    {saving ? (
                                        <>
                                            <Loader2 size={15} className="spin" />
                                            Saving…
                                        </>
                                    ) : editingSource ? (
                                        "Save Changes"
                                    ) : (
                                        "Add Source"
                                    )}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Delete Confirmation Modal */}
            {deleteTarget && (
                <div
                    className="modal-backdrop"
                    onClick={() => !deleting && setDeleteTarget(null)}
                >
                    <div
                        className="modal-dialog"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="delete-modal-title"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-header">
                            <h2 id="delete-modal-title" className="card-title">
                                {deleteTarget.totalNewsletters > 0
                                    ? "Source Has Collected Newsletters"
                                    : "Delete Newsletter Source"}
                            </h2>
                            <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => setDeleteTarget(null)}
                                disabled={deleting}
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <div className="modal-body">
                            {deleteTarget.totalNewsletters > 0 ? (
                                <p style={{ fontSize: "0.9rem", lineHeight: 1.6, color: "#475569" }}>
                                    <strong>{deleteTarget.name}</strong> has{" "}
                                    <strong>{deleteTarget.totalNewsletters}</strong> collected newsletter(s).
                                    Deleting it is blocked to protect your historical newsletters and trend analytics.
                                    You can <strong>Disable</strong> it instead to stop future fetches while keeping all existing insights intact.
                                </p>
                            ) : (
                                <p style={{ fontSize: "0.9rem", lineHeight: 1.6, color: "#475569" }}>
                                    Are you sure you want to delete{" "}
                                    <strong>{deleteTarget.name}</strong> (
                                    <span className="mono">{deleteTarget.sourceEmail}</span>)?
                                    This source has no collected newsletters yet.
                                </p>
                            )}
                        </div>

                        <div className="modal-footer">
                            <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => setDeleteTarget(null)}
                                disabled={deleting}
                            >
                                Cancel
                            </button>

                            {deleteTarget.totalNewsletters > 0 ? (
                                deleteTarget.isActive && (
                                    <button
                                        type="button"
                                        className="btn btn-primary"
                                        onClick={async () => {
                                            const target = deleteTarget;
                                            setDeleteTarget(null);
                                            await handleToggleActive(target);
                                        }}
                                    >
                                        <Power size={14} /> Disable Source Instead
                                    </button>
                                )
                            ) : (
                                <button
                                    type="button"
                                    className="btn btn-danger"
                                    onClick={handleConfirmDelete}
                                    disabled={deleting}
                                >
                                    {deleting ? (
                                        <>
                                            <Loader2 size={14} className="spin" />
                                            Deleting…
                                        </>
                                    ) : (
                                        <>
                                            <Trash2 size={14} /> Delete Source
                                        </>
                                    )}
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
