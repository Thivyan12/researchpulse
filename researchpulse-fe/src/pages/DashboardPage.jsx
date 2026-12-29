import React, { useEffect, useState, useCallback } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
    ResponsiveContainer,
    BarChart,
    Bar,
    XAxis,
    YAxis,
    Tooltip,
    CartesianGrid,
    AreaChart,
    Area
} from "recharts";
import {
    Newspaper,
    Tags,
    TrendingUp,
    Radio,
    RefreshCw,
    ArrowRight,
    Loader2,
    AlertTriangle
} from "lucide-react";
import { api } from "../api/client";
import StatusBadge from "../components/StatusBadge";

function formatDate(iso) {
    if (!iso) return "—";
    return new Date(iso).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric"
    });
}

function truncateLabel(text, max = 28) {
    if (!text) return "";
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export default function DashboardPage() {
    const navigate = useNavigate();
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    const loadDashboard = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await api.getDashboard();
            setData(res);
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadDashboard();
    }, [loadDashboard]);

    if (loading) {
        return (
            <div className="loading-panel">
                <Loader2 size={28} className="spin" color="#2563eb" />
                <div>
                    <strong>Loading ResearchPulse Dashboard…</strong>
                    <p style={{ fontSize: "0.84rem", marginTop: 4 }}>
                        Aggregating newsletters, canonical labels, and source intelligence.
                    </p>
                </div>
            </div>
        );
    }

    if (error) {
        return (
            <div className="empty-state">
                <AlertTriangle size={28} color="#e11d48" />
                <h3>Could not load dashboard</h3>
                <p style={{ fontSize: "0.88rem" }}>{error}</p>
                <button className="btn btn-primary" onClick={loadDashboard} style={{ marginTop: 8 }}>
                    <RefreshCw size={15} /> Retry
                </button>
            </div>
        );
    }

    const { summary, topLabels, sourceBreakdown, activityTimeline, recentNewsletters } = data;
    const completionPct =
        summary.totalNewsletters > 0
            ? Math.round((summary.processedNewsletters / summary.totalNewsletters) * 100)
            : 0;

    return (
        <div>
            <div className="page-header">
                <div>
                    <h1 className="page-title">Technology Intelligence Dashboard</h1>
                    <p className="page-subtitle">
                        Real-time overview of ingested AI newsletters, canonical technological development directions, and source trend momentum.
                    </p>
                </div>
                <div className="header-actions">
                    <button className="btn btn-secondary" onClick={loadDashboard}>
                        <RefreshCw size={15} /> Refresh
                    </button>
                    {summary.unprocessedNewsletters > 0 && (
                        <button
                            className="btn btn-primary"
                            onClick={() => navigate("/newsletters?processed=false")}
                        >
                            Review {summary.unprocessedNewsletters} Unprocessed
                            <ArrowRight size={15} />
                        </button>
                    )}
                </div>
            </div>

            {/* KPI Summary Grid */}
            <div className="kpi-grid">
                <div className="kpi-card">
                    <div className="kpi-top">
                        <span className="kpi-label">Total Newsletters</span>
                        <div className="kpi-icon blue">
                            <Newspaper size={18} />
                        </div>
                    </div>
                    <div className="kpi-value">{summary.totalNewsletters}</div>
                    <div className="kpi-meta">
                        <strong>{summary.processedNewsletters}</strong> processed ·{" "}
                        <strong>{summary.unprocessedNewsletters}</strong> pending
                    </div>
                </div>

                <div className="kpi-card">
                    <div className="kpi-top">
                        <span className="kpi-label">Canonical Labels</span>
                        <div className="kpi-icon indigo">
                            <Tags size={18} />
                        </div>
                    </div>
                    <div className="kpi-value">{summary.totalLabels}</div>
                    <div className="kpi-meta">Reusable technology development taxonomy</div>
                </div>

                <div className="kpi-card">
                    <div className="kpi-top">
                        <span className="kpi-label">Trend Occurrences</span>
                        <div className="kpi-icon emerald">
                            <TrendingUp size={18} />
                        </div>
                    </div>
                    <div className="kpi-value">{summary.totalOccurrences}</div>
                    <div className="kpi-meta">Section-level trend mentions identified across issues</div>
                </div>

                <div className="kpi-card">
                    <div className="kpi-top">
                        <span className="kpi-label">Newsletter Sources</span>
                        <div className="kpi-icon amber">
                            <Radio size={18} />
                        </div>
                    </div>
                    <div className="kpi-value">{summary.totalSources}</div>
                    <div className="kpi-meta">Active tracked AI intelligence feeds</div>
                </div>
            </div>

            {/* Pipeline Coverage Progress */}
            <div className="card card-padded" style={{ marginBottom: 24 }}>
                <div
                    style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 12,
                        marginBottom: 10,
                        flexWrap: "wrap"
                    }}
                >
                    <div>
                        <h2 className="card-title">AI Processing Coverage</h2>
                        <p className="card-subtitle">
                            {summary.processedNewsletters} of {summary.totalNewsletters} newsletters processed
                            {summary.failedNewsletters > 0
                                ? ` · ${summary.failedNewsletters} failed`
                                : ""}
                        </p>
                    </div>
                    <span className="mono" style={{ fontSize: "1.1rem", fontWeight: 700, color: "#0f172a" }}>
                        {completionPct}%
                    </span>
                </div>
                <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${completionPct}%` }} />
                </div>
            </div>

            {/* Charts Row */}
            <div className="charts-grid-2">
                <div className="card card-padded">
                    <div className="card-header">
                        <div>
                            <h2 className="card-title">Top Emerging Tech Directions</h2>
                            <p className="card-subtitle">
                                Highest section occurrence counts across all newsletter sources
                            </p>
                        </div>
                        <Link to="/labels" className="see-more-link">
                            All Labels <ArrowRight size={14} />
                        </Link>
                    </div>

                    {topLabels.length === 0 ? (
                        <div className="empty-state" style={{ padding: "40px 16px" }}>
                            <p>No processed trend labels yet. Process unprocessed newsletters to see top trends.</p>
                        </div>
                    ) : (
                        <div className="chart-box">
                            <ResponsiveContainer width="100%" height="100%">
                                <BarChart
                                    data={topLabels}
                                    layout="vertical"
                                    margin={{ top: 6, right: 24, left: 10, bottom: 6 }}
                                >
                                    <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#e2e8f0" />
                                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 12, fill: "#64748b" }} />
                                    <YAxis
                                        type="category"
                                        dataKey="labelName"
                                        width={175}
                                        tickFormatter={(v) => truncateLabel(v, 24)}
                                        tick={{ fontSize: 12, fill: "#334155", fontWeight: 500 }}
                                    />
                                    <Tooltip
                                        contentStyle={{
                                            borderRadius: 10,
                                            border: "1px solid #e2e8f0",
                                            boxShadow: "0 6px 18px rgba(15,23,42,0.08)"
                                        }}
                                        formatter={(value) => [`${value} occurrences`, "Frequency"]}
                                    />
                                    <Bar
                                        dataKey="totalOccurrences"
                                        fill="#2563eb"
                                        radius={[0, 6, 6, 0]}
                                        barSize={22}
                                    />
                                </BarChart>
                            </ResponsiveContainer>
                        </div>
                    )}
                </div>

                <div className="card card-padded">
                    <div className="card-header">
                        <div>
                            <h2 className="card-title">Ingestion &amp; Trend Volume Over Time</h2>
                            <p className="card-subtitle">
                                Daily newsletter arrivals vs. extracted technology occurrences
                            </p>
                        </div>
                    </div>

                    {activityTimeline.length === 0 ? (
                        <div className="empty-state" style={{ padding: "40px 16px" }}>
                            <p>No timeline activity recorded yet.</p>
                        </div>
                    ) : (
                        <div className="chart-box">
                            <ResponsiveContainer width="100%" height="100%">
                                <AreaChart
                                    data={activityTimeline}
                                    margin={{ top: 10, right: 20, left: 0, bottom: 6 }}
                                >
                                    <defs>
                                        <linearGradient id="occGrad" x1="0" y1="0" x2="0" y2="1">
                                            <stop offset="5%" stopColor="#2563eb" stopOpacity={0.28} />
                                            <stop offset="95%" stopColor="#2563eb" stopOpacity={0.02} />
                                        </linearGradient>
                                        <linearGradient id="nlGrad" x1="0" y1="0" x2="0" y2="1">
                                            <stop offset="5%" stopColor="#10b981" stopOpacity={0.25} />
                                            <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                                        </linearGradient>
                                    </defs>
                                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                                    <XAxis dataKey="date" tick={{ fontSize: 12, fill: "#64748b" }} />
                                    <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: "#64748b" }} />
                                    <Tooltip
                                        contentStyle={{
                                            borderRadius: 10,
                                            border: "1px solid #e2e8f0",
                                            boxShadow: "0 6px 18px rgba(15,23,42,0.08)"
                                        }}
                                    />
                                    <Area
                                        type="monotone"
                                        dataKey="occurrences"
                                        name="Trend Occurrences"
                                        stroke="#2563eb"
                                        strokeWidth={2.4}
                                        fill="url(#occGrad)"
                                    />
                                    <Area
                                        type="monotone"
                                        dataKey="newsletters"
                                        name="Newsletters"
                                        stroke="#10b981"
                                        strokeWidth={2.2}
                                        fill="url(#nlGrad)"
                                    />
                                </AreaChart>
                            </ResponsiveContainer>
                        </div>
                    )}
                </div>
            </div>

            {/* Sources Overview */}
            <div style={{ marginBottom: 24 }}>
                <div className="card-header" style={{ marginBottom: 14 }}>
                    <div>
                        <h2 className="card-title">Tracked Newsletter Sources</h2>
                        <p className="card-subtitle">
                            Click any source to inspect its dedicated 3-chart trend analysis
                        </p>
                    </div>
                    <Link to="/source-analytics" className="see-more-link">
                        Open Source Analytics <ArrowRight size={14} />
                    </Link>
                </div>

                <div className="source-selector-grid" style={{ marginBottom: 0 }}>
                    {sourceBreakdown.map((src) => (
                        <button
                            key={src.id}
                            type="button"
                            className="source-tab-card"
                            onClick={() => navigate(`/source-analytics?resourceId=${src.id}`)}
                        >
                            <div className="source-tab-header">
                                <div>
                                    <div className="source-name">{src.name}</div>
                                    <div className="source-email mono">{src.sourceEmail}</div>
                                </div>
                                <ArrowRight size={17} color="#2563eb" />
                            </div>
                            <div className="source-stats-row">
                                <span>
                                    <strong>{src.totalNewsletters}</strong> newsletters
                                </span>
                                <span>
                                    <strong>{src.processedNewsletters}</strong> processed
                                </span>
                                <span>
                                    <strong>{src.uniqueLabels}</strong> unique labels
                                </span>
                                <span>
                                    <strong>{src.totalOccurrences}</strong> mentions
                                </span>
                            </div>
                        </button>
                    ))}
                </div>
            </div>

            {/* Recent Newsletters */}
            <div className="card card-padded">
                <div className="card-header">
                    <div>
                        <h2 className="card-title">Recent Newsletters</h2>
                        <p className="card-subtitle">Latest synced issues from Gmail</p>
                    </div>
                    <Link to="/newsletters" className="see-more-link">
                        View All Newsletters <ArrowRight size={14} />
                    </Link>
                </div>

                {recentNewsletters.length === 0 ? (
                    <p style={{ color: "#64748b", fontSize: "0.9rem" }}>No newsletters ingested yet.</p>
                ) : (
                    <div className="data-table-wrap">
                        <table className="data-table">
                            <thead>
                                <tr>
                                    <th>Source</th>
                                    <th>Excerpt</th>
                                    <th>Date</th>
                                    <th>Labels</th>
                                    <th>Status</th>
                                    <th></th>
                                </tr>
                            </thead>
                            <tbody>
                                {recentNewsletters.map((nl) => (
                                    <tr key={nl.messageId}>
                                        <td>
                                            <strong>{nl.resourceName}</strong>
                                        </td>
                                        <td style={{ maxWidth: 420 }}>{nl.excerpt}</td>
                                        <td style={{ whiteSpace: "nowrap" }}>{formatDate(nl.createdAt)}</td>
                                        <td className="mono">{nl.labelCount}</td>
                                        <td>
                                            <StatusBadge isProcessed={nl.isProcessed} status={nl.status} />
                                        </td>
                                        <td>
                                            <Link
                                                to={`/newsletters/${encodeURIComponent(nl.messageId)}`}
                                                className="see-more-link"
                                            >
                                                Read <ArrowRight size={13} />
                                            </Link>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
}
