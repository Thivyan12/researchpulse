import React, { useEffect, useState, useCallback } from "react";
import { Link } from "react-router-dom";
import {
    Download,
    RefreshCw,
    Loader2,
    CheckCircle2,
    AlertCircle,
    Clock,
    Mail,
    Calendar,
    ArrowRight,
    AlertTriangle,
    Radio,
    KeyRound,
    ExternalLink,
    X
} from "lucide-react";
import { api } from "../api/client";

const BACKEND_ORIGIN =
    import.meta.env.VITE_API_BASE_URL || "http://localhost:3000";
const GMAIL_RECONNECT_URL = `${BACKEND_ORIGIN}/auth/google`;

function isGmailAuthError(message) {
    if (!message || typeof message !== "string") return false;
    return /invalid_grant|refresh token|token has been expired|revoked|login required/i.test(
        message
    );
}

function formatDateTime(iso) {
    if (!iso) return "Never fetched";
    return new Date(iso).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
    });
}

function FetchStatusBadge({ state }) {
    if (state === "fetching") {
        return (
            <span className="status-badge processing">
                <Loader2 size={13} className="spin" /> Fetching…
            </span>
        );
    }
    if (state === "completed") {
        return (
            <span className="status-badge processed">
                <CheckCircle2 size={14} /> Completed
            </span>
        );
    }
    if (state === "failed") {
        return (
            <span className="status-badge failed">
                <AlertCircle size={14} /> Failed
            </span>
        );
    }
    return (
        <span className="status-badge unprocessed">
            <Clock size={13} /> Ready
        </span>
    );
}

export default function FetchNewslettersPage() {
    const [sources, setSources] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    // Per-source live fetch state: { [resourceId]: { state, startedAt, completedAt, discoveredCount, storedCount, skippedCount, error } }
    const [fetchStates, setFetchStates] = useState({});
    const [fetchingAll, setFetchingAll] = useState(false);
    const [banner, setBanner] = useState(null);

    const loadSources = useCallback(async ({ silent = false } = {}) => {
        if (!silent) setLoading(true);
        setError(null);
        try {
            const res = await api.getResources();
            setSources(res.resources || []);
        } catch (err) {
            setError(err.message);
        } finally {
            if (!silent) setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadSources();
    }, [loadSources]);

    const activeSources = sources.filter((s) => s.isActive);
    const anySourceFetching =
        fetchingAll ||
        Object.values(fetchStates).some((st) => st?.state === "fetching");

    const handleFetchSingle = async (src) => {
        const startedAt = new Date().toISOString();
        setBanner(null);

        setFetchStates((prev) => ({
            ...prev,
            [src.id]: {
                state: "fetching",
                startedAt,
                completedAt: null,
                discoveredCount: 0,
                storedCount: 0,
                skippedCount: 0,
                error: null
            }
        }));

        try {
            const res = await api.fetchNewsletters({ resourceId: src.id });
            const item = res.sourceResults?.[0];

            setFetchStates((prev) => ({
                ...prev,
                [src.id]: {
                    state: "completed",
                    startedAt: item?.startedAt || startedAt,
                    completedAt: item?.completedAt || new Date().toISOString(),
                    discoveredCount: item?.discoveredCount ?? res.totalDiscovered ?? 0,
                    storedCount: item?.storedCount ?? res.totalStored ?? res.total ?? 0,
                    skippedCount: item?.skippedCount ?? res.totalSkipped ?? 0,
                    error: null
                }
            }));

            const stored = item?.storedCount ?? res.totalStored ?? res.total ?? 0;
            const skipped = item?.skippedCount ?? res.totalSkipped ?? 0;

            setBanner({
                type: "success",
                text: `Fetched "${src.name}": ${stored} new newsletter${stored === 1 ? "" : "s"} collected, ${skipped} duplicate/older message${skipped === 1 ? "" : "s"} skipped.`,
                storedCount: stored
            });

            await loadSources({ silent: true });
        } catch (err) {
            const failedItem = err.data?.sourceResults?.[0];
            setFetchStates((prev) => ({
                ...prev,
                [src.id]: {
                    state: "failed",
                    startedAt: failedItem?.startedAt || startedAt,
                    completedAt: failedItem?.completedAt || new Date().toISOString(),
                    discoveredCount: 0,
                    storedCount: 0,
                    skippedCount: 0,
                    error: err.message
                }
            }));

            setBanner({
                type: "error",
                isAuthError: isGmailAuthError(err.message),
                text: isGmailAuthError(err.message)
                    ? `Gmail session expired while fetching "${src.name}" (${err.message}). Reconnect Gmail, then click Fetch again.`
                    : `Failed to fetch "${src.name}": ${err.message}`
            });
        }
    };

    const handleFetchAll = async () => {
        if (activeSources.length === 0) return;

        const startedAt = new Date().toISOString();
        setFetchingAll(true);
        setBanner(null);

        setFetchStates((prev) => {
            const next = { ...prev };
            for (const src of activeSources) {
                next[src.id] = {
                    state: "fetching",
                    startedAt,
                    completedAt: null,
                    discoveredCount: 0,
                    storedCount: 0,
                    skippedCount: 0,
                    error: null
                };
            }
            return next;
        });

        try {
            const res = await api.fetchNewsletters({});
            const resultsById = new Map(
                (res.sourceResults || []).map((r) => [r.resourceId, r])
            );

            setFetchStates((prev) => {
                const next = { ...prev };
                for (const src of activeSources) {
                    const item = resultsById.get(src.id);
                    if (item) {
                        next[src.id] = {
                            state: item.status === "failed" ? "failed" : "completed",
                            startedAt: item.startedAt,
                            completedAt: item.completedAt,
                            discoveredCount: item.discoveredCount,
                            storedCount: item.storedCount,
                            skippedCount: item.skippedCount,
                            error: item.error
                        };
                    }
                }
                return next;
            });

            const stored = res.totalStored ?? res.total ?? 0;
            const skipped = res.totalSkipped ?? 0;
            const failedCount = res.failedCount ?? 0;

            const failedResults = (res.sourceResults || []).filter(
                (r) => r.status === "failed"
            );
            const hasAuthError = failedResults.some((r) =>
                isGmailAuthError(r.error)
            );

            setBanner({
                type: failedCount > 0 && stored === 0 ? "error" : "success",
                isAuthError: hasAuthError,
                text: hasAuthError
                    ? "Gmail session expired (invalid_grant). Reconnect Gmail and try fetching again."
                    : `Fetch All finished across ${activeSources.length} active source${activeSources.length === 1 ? "" : "s"}: ${stored} new newsletter${stored === 1 ? "" : "s"} collected, ${skipped} skipped${failedCount > 0 ? `, ${failedCount} failed` : ""}.`,
                storedCount: stored
            });

            await loadSources({ silent: true });
        } catch (err) {
            setFetchStates((prev) => {
                const next = { ...prev };
                for (const src of activeSources) {
                    next[src.id] = {
                        state: "failed",
                        startedAt,
                        completedAt: new Date().toISOString(),
                        discoveredCount: 0,
                        storedCount: 0,
                        skippedCount: 0,
                        error: err.message
                    };
                }
                return next;
            });

            setBanner({
                type: "error",
                isAuthError: isGmailAuthError(err.message),
                text: isGmailAuthError(err.message)
                    ? `Gmail session expired (${err.message}). Reconnect Gmail, then try Fetch All again.`
                    : `Fetch All failed: ${err.message}`
            });
        } finally {
            setFetchingAll(false);
        }
    };

    return (
        <div>
            <div className="page-header">
                <div>
                    <h1 className="page-title">Fetch Newsletters</h1>
                    <p className="page-subtitle">
                        Retrieve the latest newsletter issues from your configured sources. Newly collected newsletters appear in the Newsletters module as unprocessed so you can analyze them whenever you are ready.
                    </p>
                </div>
                <div className="header-actions">
                    <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => loadSources()}
                        disabled={loading || anySourceFetching}
                    >
                        <RefreshCw size={15} className={loading ? "spin" : ""} /> Refresh
                    </button>

                    <button
                        type="button"
                        className="btn btn-primary"
                        onClick={handleFetchAll}
                        disabled={loading || anySourceFetching || activeSources.length === 0}
                    >
                        {fetchingAll ? (
                            <>
                                <Loader2 size={15} className="spin" />
                                Fetching All Sources…
                            </>
                        ) : (
                            <>
                                <Download size={15} />
                                Fetch All Active ({activeSources.length})
                            </>
                        )}
                    </button>
                </div>
            </div>

            {banner && (
                <div className={`result-banner ${banner.type}`}>
                    <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                        <span>{banner.text}</span>
                        {banner.isAuthError && (
                            <a
                                href={GMAIL_RECONNECT_URL}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="btn btn-primary btn-sm"
                            >
                                <KeyRound size={14} />
                                Reconnect Gmail
                                <ExternalLink size={12} />
                            </a>
                        )}
                        {banner.storedCount > 0 && (
                            <Link
                                to="/newsletters?processed=false"
                                className="see-more-link"
                                style={{ color: "inherit", textDecoration: "underline" }}
                            >
                                View Unprocessed Newsletters <ArrowRight size={13} />
                            </Link>
                        )}
                    </div>
                    <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setBanner(null)}
                        aria-label="Dismiss message"
                    >
                        <X size={15} />
                    </button>
                </div>
            )}

            {loading ? (
                <div className="loading-panel">
                    <Loader2 size={28} className="spin" color="#2563eb" />
                    <span>Loading configured newsletter sources…</span>
                </div>
            ) : error ? (
                <div className="empty-state">
                    <AlertTriangle size={28} color="#e11d48" />
                    <h3>Failed to load sources</h3>
                    <p style={{ fontSize: "0.88rem" }}>{error}</p>
                    <button className="btn btn-primary" onClick={() => loadSources()}>
                        Retry
                    </button>
                </div>
            ) : sources.length === 0 ? (
                <div className="empty-state">
                    <Radio size={32} color="#64748b" />
                    <h3>No newsletter sources configured</h3>
                    <p style={{ fontSize: "0.88rem" }}>
                        Add a newsletter source first to retrieve issues from your inbox.
                    </p>
                    <Link to="/sources" className="btn btn-primary" style={{ marginTop: 8 }}>
                        Manage Sources <ArrowRight size={15} />
                    </Link>
                </div>
            ) : (
                <div className="source-manage-grid">
                    {sources.map((src) => {
                        const st = fetchStates[src.id] || { state: "ready" };
                        const isThisFetching = st.state === "fetching";

                        return (
                            <article key={src.id} className="card source-manage-card">
                                <div className="source-manage-body">
                                    <div className="source-tab-header">
                                        <div>
                                            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                                                <h3 className="source-name">{src.name}</h3>
                                                {!src.isActive && (
                                                    <span className="status-badge disabled">Disabled</span>
                                                )}
                                            </div>
                                            <div className="source-meta-line">
                                                <Mail size={13} />
                                                <span className="mono">{src.sourceEmail}</span>
                                            </div>
                                        </div>

                                        <FetchStatusBadge state={st.state} />
                                    </div>

                                    <div className="source-kpi-strip">
                                        <div>
                                            <span className="source-kpi-num mono">
                                                {src.totalNewsletters}
                                            </span>
                                            <span className="source-kpi-lbl">Total Stored</span>
                                        </div>
                                        <div>
                                            <span className="source-kpi-num mono">
                                                {src.unprocessedNewsletters}
                                            </span>
                                            <span className="source-kpi-lbl">Unprocessed</span>
                                        </div>
                                        <div>
                                            <span className="source-kpi-num mono">
                                                {src.processedNewsletters}
                                            </span>
                                            <span className="source-kpi-lbl">Processed</span>
                                        </div>
                                    </div>

                                    <div className="source-meta-line">
                                        <Calendar size={13} />
                                        <span>Last synced: {formatDateTime(src.lastFetchedAt)}</span>
                                    </div>

                                    {/* Per-source Fetch Summary once started/completed/failed */}
                                    {st.state !== "ready" && (
                                        <div
                                            className={`fetch-result-box ${st.state}`}
                                        >
                                            {st.state === "fetching" ? (
                                                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                                    <Loader2 size={14} className="spin" color="#2563eb" />
                                                    <span>
                                                        Checking inbox for new issues from <strong>{src.name}</strong>…
                                                    </span>
                                                </div>
                                            ) : st.state === "failed" ? (
                                                <div>
                                                    <div style={{ fontWeight: 700, color: "#be123c", marginBottom: 4 }}>
                                                        {isGmailAuthError(st.error)
                                                            ? "Gmail Connection Expired"
                                                            : "Fetch Failed"}
                                                    </div>
                                                    <p style={{ fontSize: "0.82rem", color: "#9f1239", lineHeight: 1.45 }}>
                                                        {isGmailAuthError(st.error)
                                                            ? `Authorization expired (${st.error}). Reconnect your Gmail account, then click Fetch again.`
                                                            : st.error || "Unable to fetch newsletters."}
                                                    </p>
                                                    {isGmailAuthError(st.error) && (
                                                        <div style={{ marginTop: 10 }}>
                                                            <a
                                                                href={GMAIL_RECONNECT_URL}
                                                                target="_blank"
                                                                rel="noopener noreferrer"
                                                                className="btn btn-primary btn-sm"
                                                            >
                                                                <KeyRound size={13} />
                                                                Reconnect Gmail
                                                                <ExternalLink size={12} />
                                                            </a>
                                                        </div>
                                                    )}
                                                </div>
                                            ) : (
                                                <div className="fetch-metrics-grid">
                                                    <div>
                                                        <span className="fetch-metric-label">Discovered</span>
                                                        <strong className="mono">{st.discoveredCount}</strong>
                                                    </div>
                                                    <div>
                                                        <span className="fetch-metric-label">New Stored</span>
                                                        <strong className="mono" style={{ color: "#059669" }}>
                                                            {st.storedCount}
                                                        </strong>
                                                    </div>
                                                    <div>
                                                        <span className="fetch-metric-label">Skipped</span>
                                                        <strong className="mono">{st.skippedCount}</strong>
                                                    </div>
                                                    <div style={{ gridColumn: "1 / -1", fontSize: "0.75rem", color: "#64748b" }}>
                                                        Started: {formatDateTime(st.startedAt)} · Completed:{" "}
                                                        {formatDateTime(st.completedAt)}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>

                                <div className="newsletter-card-footer">
                                    <Link
                                        to={`/newsletters?resourceId=${src.id}`}
                                        className="see-more-link"
                                    >
                                        Browse Issues <ArrowRight size={13} />
                                    </Link>

                                    <button
                                        type="button"
                                        className="btn btn-primary btn-sm"
                                        disabled={!src.isActive || anySourceFetching}
                                        onClick={() => handleFetchSingle(src)}
                                    >
                                        {isThisFetching ? (
                                            <>
                                                <Loader2 size={13} className="spin" />
                                                Fetching…
                                            </>
                                        ) : (
                                            <>
                                                <Download size={13} />
                                                Fetch
                                            </>
                                        )}
                                    </button>
                                </div>
                            </article>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
