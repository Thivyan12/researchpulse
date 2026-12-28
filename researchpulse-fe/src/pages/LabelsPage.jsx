import React, { useEffect, useState, useCallback, useMemo } from "react";
import {
    Search,
    Tags,
    RefreshCw,
    Loader2,
    AlertTriangle,
    TrendingUp,
    Newspaper
} from "lucide-react";
import { api } from "../api/client";

export default function LabelsPage() {
    const [labels, setLabels] = useState([]);
    const [search, setSearch] = useState("");
    const [sortBy, setSortBy] = useState("occurrences"); // "occurrences" | "name" | "newest"
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    const loadLabels = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await api.getLabels();
            setLabels(res.labels || []);
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadLabels();
    }, [loadLabels]);

    const filteredLabels = useMemo(() => {
        const term = search.trim().toLowerCase();

        const matched = term
            ? labels.filter(
                  (lbl) =>
                      lbl.name.toLowerCase().includes(term) ||
                      lbl.description.toLowerCase().includes(term)
              )
            : labels;

        return [...matched].sort((a, b) => {
            if (sortBy === "name") {
                return a.name.localeCompare(b.name);
            }
            if (sortBy === "newest") {
                return new Date(b.createdAt) - new Date(a.createdAt);
            }
            return b.totalOccurrences - a.totalOccurrences || a.name.localeCompare(b.name);
        });
    }, [labels, search, sortBy]);

    return (
        <div>
            <div className="page-header">
                <div>
                    <h1 className="page-title">Canonical Labels Taxonomy</h1>
                    <p className="page-subtitle">
                        Reference catalogue of technological development directions tracked across ResearchPulse newsletters, along with their descriptions and source coverage.
                    </p>
                </div>
                <div className="header-actions">
                    <button className="btn btn-secondary" onClick={loadLabels} disabled={loading}>
                        <RefreshCw size={15} className={loading ? "spin" : ""} /> Refresh
                    </button>
                </div>
            </div>

            {/* Search & Sort Toolbar */}
            <div className="filter-toolbar">
                <div className="search-wrap" style={{ flex: 1, maxWidth: 420 }}>
                    <Search size={15} />
                    <input
                        type="text"
                        className="input-control"
                        style={{ width: "100%" }}
                        placeholder="Search label name or description…"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                    />
                </div>

                <div className="filter-group">
                    <span style={{ fontSize: "0.84rem", color: "#64748b", fontWeight: 500 }}>
                        Showing <strong>{filteredLabels.length}</strong> of {labels.length} labels
                    </span>

                    <select
                        className="select-control"
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value)}
                        aria-label="Sort labels"
                    >
                        <option value="occurrences">Sort: Most Frequent</option>
                        <option value="name">Sort: Name (A–Z)</option>
                        <option value="newest">Sort: Recently Created</option>
                    </select>
                </div>
            </div>

            {loading ? (
                <div className="loading-panel">
                    <Loader2 size={28} className="spin" color="#2563eb" />
                    <span>Loading canonical label taxonomy…</span>
                </div>
            ) : error ? (
                <div className="empty-state">
                    <AlertTriangle size={28} color="#e11d48" />
                    <h3>Failed to load labels</h3>
                    <p style={{ fontSize: "0.88rem" }}>{error}</p>
                    <button className="btn btn-primary" onClick={loadLabels}>
                        Retry
                    </button>
                </div>
            ) : filteredLabels.length === 0 ? (
                <div className="empty-state">
                    <Tags size={32} color="#64748b" />
                    <h3>
                        {labels.length === 0
                            ? "No canonical labels created yet"
                            : "No labels match your search"}
                    </h3>
                    <p style={{ fontSize: "0.88rem" }}>
                        {labels.length === 0
                            ? "Process newsletters through the Gemini pipeline to start building the taxonomy."
                            : "Try another keyword."}
                    </p>
                </div>
            ) : (
                <div className="labels-grid">
                    {filteredLabels.map((lbl) => (
                        <article key={lbl.id} className="label-card">
                            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                                <div
                                    style={{
                                        display: "flex",
                                        alignItems: "flex-start",
                                        justifyContent: "space-between",
                                        gap: 10
                                    }}
                                >
                                    <h3 className="label-card-name">{lbl.name}</h3>
                                    <span
                                        className="mono"
                                        style={{
                                            fontSize: "0.73rem",
                                            color: "#64748b",
                                            background: "#f1f5f9",
                                            padding: "2px 8px",
                                            borderRadius: 6,
                                            flexShrink: 0
                                        }}
                                    >
                                        #{lbl.id}
                                    </span>
                                </div>

                                <p className="label-card-desc">{lbl.description}</p>

                                {lbl.sources.length > 0 && (
                                    <div className="label-tags-row">
                                        {lbl.sources.map((src) => (
                                            <span key={src.resourceId} className="label-tag">
                                                <span>{src.resourceName}</span>
                                                <span className="occ">×{src.occurrences}</span>
                                            </span>
                                        ))}
                                    </div>
                                )}
                            </div>

                            <div className="label-card-footer">
                                <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                                    <TrendingUp size={14} color="#2563eb" />
                                    <strong style={{ color: "#0f172a" }}>{lbl.totalOccurrences}</strong>{" "}
                                    occurrence{lbl.totalOccurrences === 1 ? "" : "s"}
                                </span>
                                <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                                    <Newspaper size={14} color="#64748b" />
                                    <strong style={{ color: "#0f172a" }}>{lbl.newsletterCount}</strong>{" "}
                                    newsletter{lbl.newsletterCount === 1 ? "" : "s"}
                                </span>
                            </div>
                        </article>
                    ))}
                </div>
            )}
        </div>
    );
}
