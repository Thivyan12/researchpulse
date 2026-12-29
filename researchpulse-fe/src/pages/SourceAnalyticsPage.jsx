import React, { useEffect, useState, useCallback } from "react";
import { useSearchParams, Link } from "react-router-dom";
import {
    ResponsiveContainer,
    BarChart,
    Bar,
    XAxis,
    YAxis,
    Tooltip,
    CartesianGrid,
    PieChart,
    Pie,
    Cell,
    Legend,
    RadarChart,
    PolarGrid,
    PolarAngleAxis,
    PolarRadiusAxis,
    Radar
} from "recharts";
import {
    Radio,
    Loader2,
    BarChart3,
    PieChart as PieChartIcon,
    Compass,
    TrendingUp,
    Newspaper,
    Tags,
    Layers,
    AlertTriangle,
    RefreshCw,
    ArrowRight
} from "lucide-react";
import { api } from "../api/client";

const CHART_COLORS = [
    "#2563eb",
    "#059669",
    "#7c3aed",
    "#d97706",
    "#0891b2",
    "#e11d48",
    "#4f46e5",
    "#64748b"
];

const CHART_TABS = [
    { id: "horizontal_bar", label: "Horizontal Bar", icon: BarChart3 },
    { id: "pie_distribution", label: "Pie Distribution", icon: PieChartIcon },
    { id: "coverage_radar", label: "Coverage Radar", icon: Compass }
];

function truncate(text, max = 28) {
    if (!text) return "";
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function CustomBarTooltip({ active, payload }) {
    if (!active || !payload || !payload.length) return null;
    const item = payload[0].payload;
    return (
        <div
            style={{
                background: "#ffffff",
                border: "1px solid #e2e8f0",
                borderRadius: 10,
                padding: "12px 14px",
                maxWidth: 320,
                boxShadow: "0 8px 20px rgba(15,23,42,0.12)"
            }}
        >
            <div style={{ fontWeight: 700, color: "#0f172a", marginBottom: 4 }}>
                {item.labelName}
            </div>
            <div style={{ fontSize: "0.8rem", color: "#475569", marginBottom: 8, lineHeight: 1.45 }}>
                {item.labelDescription}
            </div>
            <div style={{ fontSize: "0.82rem", color: "#0f172a", display: "flex", gap: 14 }}>
                <span>
                    <strong>{item.totalOccurrences}</strong> occurrences
                </span>
                <span>
                    <strong>{item.newsletterCount}</strong> newsletters
                </span>
                <span>
                    <strong>{item.sharePercent}%</strong> share
                </span>
            </div>
        </div>
    );
}

export default function SourceAnalyticsPage() {
    const [searchParams, setSearchParams] = useSearchParams();
    const [resources, setResources] = useState([]);
    const [loadingSources, setLoadingSources] = useState(true);
    const [selectedSourceId, setSelectedSourceId] = useState(null);

    const [analytics, setAnalytics] = useState(null);
    const [loadingAnalytics, setLoadingAnalytics] = useState(false);
    const [error, setError] = useState(null);
    const [activeChartTab, setActiveChartTab] = useState("horizontal_bar");

    const fetchSourceAnalytics = useCallback(async (resourceId) => {
        setSelectedSourceId(resourceId);
        setLoadingAnalytics(true);
        setError(null);
        setAnalytics(null);

        try {
            const data = await api.getResourceAnalytics(resourceId);
            setAnalytics(data);
            setActiveChartTab("horizontal_bar");
        } catch (err) {
            setError(err.message);
        } finally {
            setLoadingAnalytics(false);
        }
    }, []);

    const loadResources = useCallback(async () => {
        setLoadingSources(true);
        setError(null);
        try {
            const res = await api.getResources();
            const list = res.resources || [];
            setResources(list);

            const paramId = Number(searchParams.get("resourceId"));
            if (Number.isInteger(paramId) && list.some((r) => r.id === paramId)) {
                fetchSourceAnalytics(paramId);
            }
        } catch (err) {
            setError(err.message);
        } finally {
            setLoadingSources(false);
        }
    }, [searchParams, fetchSourceAnalytics]);

    useEffect(() => {
        loadResources();
    }, [loadResources]);

    const handleSelectSource = (resourceId) => {
        setSearchParams({ resourceId: String(resourceId) });
        fetchSourceAnalytics(resourceId);
    };

    return (
        <div>
            <div className="page-header">
                <div>
                    <h1 className="page-title">Source Trend Analytics</h1>
                    <p className="page-subtitle">
                        Explore technology development directions and emerging trends identified across your subscribed newsletter sources.
                    </p>
                </div>
                <div className="header-actions">
                    <button
                        className="btn btn-secondary"
                        onClick={() =>
                            selectedSourceId
                                ? fetchSourceAnalytics(selectedSourceId)
                                : loadResources()
                        }
                    >
                        <RefreshCw size={15} /> Refresh
                    </button>
                </div>
            </div>

            {/* Source Selector Cards */}
            {loadingSources ? (
                <div className="loading-panel">
                    <Loader2 size={24} className="spin" color="#2563eb" />
                    <span>Loading newsletter sources…</span>
                </div>
            ) : (
                <div className="source-selector-grid">
                    {resources.map((src) => {
                        const isSelected = selectedSourceId === src.id;
                        return (
                            <button
                                key={src.id}
                                type="button"
                                className={`source-tab-card ${isSelected ? "selected" : ""}`}
                                onClick={() => handleSelectSource(src.id)}
                            >
                                <div className="source-tab-header">
                                    <div>
                                        <div className="source-name">{src.name}</div>
                                        <div className="source-email mono">{src.sourceEmail}</div>
                                    </div>
                                    <span
                                        className="status-badge"
                                        style={{
                                            background: isSelected ? "#2563eb" : "#f1f5f9",
                                            color: isSelected ? "#ffffff" : "#475569"
                                        }}
                                    >
                                        <Radio size={12} />
                                        {isSelected ? "Selected" : "Analyze"}
                                    </span>
                                </div>
                                <div className="source-stats-row">
                                    <span>
                                        <strong>{src.totalNewsletters}</strong> newsletters
                                    </span>
                                    <span>
                                        <strong>{src.processedNewsletters}</strong> processed
                                    </span>
                                    <span>
                                        <strong>{src.uniqueLabels}</strong> labels
                                    </span>
                                    <span>
                                        <strong>{src.totalOccurrences}</strong> occurrences
                                    </span>
                                </div>
                            </button>
                        );
                    })}
                </div>
            )}

            {/* Prompt when no source selected yet */}
            {!loadingSources && !selectedSourceId && !error && (
                <div className="empty-state">
                    <BarChart3 size={34} color="#2563eb" />
                    <h3>Select a newsletter source to explore its trends</h3>
                    <p style={{ fontSize: "0.9rem", maxWidth: 480 }}>
                        Select a newsletter source to explore its technology trends through interactive visualizations.
                    </p>
                </div>
            )}

            {/* Explicit Loading State on Source Click */}
            {loadingAnalytics && (
                <div>
                    <div className="loading-panel" style={{ padding: "40px 24px" }}>
                        <Loader2 size={30} className="spin" color="#2563eb" />
                        <div>
                            <strong>Loading source trend analytics…</strong>
                            <p style={{ fontSize: "0.85rem", marginTop: 4 }}>
                                Preparing trend distributions and interactive visualizations.
                            </p>
                        </div>
                    </div>
                    <div className="skeleton-grid">
                        <div className="skeleton-box" />
                        <div className="skeleton-box" />
                    </div>
                </div>
            )}

            {/* Error State */}
            {error && !loadingAnalytics && (
                <div className="empty-state">
                    <AlertTriangle size={28} color="#e11d48" />
                    <h3>Failed to load analytics</h3>
                    <p style={{ fontSize: "0.88rem" }}>{error}</p>
                </div>
            )}

            {/* Source Analytics Visualizations */}
            {analytics && !loadingAnalytics && (
                <div>
                    {/* Source KPIs */}
                    <div className="kpi-grid">
                        <div className="kpi-card">
                            <div className="kpi-top">
                                <span className="kpi-label">Newsletters</span>
                                <div className="kpi-icon blue">
                                    <Newspaper size={18} />
                                </div>
                            </div>
                            <div className="kpi-value">{analytics.kpis.totalNewsletters}</div>
                            <div className="kpi-meta">
                                <strong>{analytics.kpis.processedNewsletters}</strong> processed ·{" "}
                                <strong>{analytics.kpis.unprocessedNewsletters}</strong> pending
                            </div>
                        </div>

                        <div className="kpi-card">
                            <div className="kpi-top">
                                <span className="kpi-label">Unique Tech Labels</span>
                                <div className="kpi-icon indigo">
                                    <Tags size={18} />
                                </div>
                            </div>
                            <div className="kpi-value">{analytics.kpis.uniqueLabels}</div>
                            <div className="kpi-meta">Distinct directions in {analytics.resource.name}</div>
                        </div>

                        <div className="kpi-card">
                            <div className="kpi-top">
                                <span className="kpi-label">Total Occurrences</span>
                                <div className="kpi-icon emerald">
                                    <TrendingUp size={18} />
                                </div>
                            </div>
                            <div className="kpi-value">{analytics.kpis.totalOccurrences}</div>
                            <div className="kpi-meta">Total trend mentions across analyzed issues</div>
                        </div>

                        <div className="kpi-card">
                            <div className="kpi-top">
                                <span className="kpi-label">Avg Signals / Issue</span>
                                <div className="kpi-icon amber">
                                    <Layers size={18} />
                                </div>
                            </div>
                            <div className="kpi-value">{analytics.kpis.avgOccurrencesPerNewsletter}</div>
                            <div className="kpi-meta">Average trend signals per analyzed issue</div>
                        </div>
                    </div>

                    {analytics.allLabels.length === 0 ? (
                        <div className="empty-state">
                            <Tags size={30} color="#64748b" />
                            <h3>No analyzed trend data for {analytics.resource.name} yet</h3>
                            <p style={{ fontSize: "0.88rem", maxWidth: 460 }}>
                                Once newsletters from this source are analyzed, their technology development trends will appear here.
                            </p>
                            <Link
                                to={`/newsletters?processed=false&resourceId=${analytics.resource.id}`}
                                className="btn btn-primary"
                                style={{ marginTop: 8 }}
                            >
                                Analyze Unprocessed Issues <ArrowRight size={15} />
                            </Link>
                        </div>
                    ) : (
                        <>
                            {/* Tabbed Visualization Panel */}
                            <div className="card card-padded" style={{ marginBottom: 22 }}>
                                <div className="chart-tabs-bar" role="tablist" aria-label="Trend visualizations">
                                    {CHART_TABS.map(({ id, label, icon: Icon }) => {
                                        const isActive = activeChartTab === id;
                                        return (
                                            <button
                                                key={id}
                                                type="button"
                                                role="tab"
                                                aria-selected={isActive}
                                                className={`chart-tab-btn ${isActive ? "active" : ""}`}
                                                onClick={() => setActiveChartTab(id)}
                                            >
                                                <Icon size={16} />
                                                <span>{label}</span>
                                            </button>
                                        );
                                    })}
                                </div>

                                {/* Tab 1: Horizontal Bar */}
                                {activeChartTab === "horizontal_bar" && (
                                    <div>
                                        <div className="card-header">
                                            <div>
                                                <h2 className="card-title">Top Tech Directions</h2>
                                                <p className="card-subtitle">
                                                    Ranked by total mentions across {analytics.resource.name}
                                                </p>
                                            </div>
                                        </div>
                                        <div className="chart-box-tall" style={{ height: 420 }}>
                                            <ResponsiveContainer width="100%" height="100%">
                                                <BarChart
                                                    data={analytics.charts.horizontalBar}
                                                    layout="vertical"
                                                    margin={{ top: 8, right: 28, left: 10, bottom: 8 }}
                                                >
                                                    <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#e2e8f0" />
                                                    <XAxis
                                                        type="number"
                                                        allowDecimals={false}
                                                        tick={{ fontSize: 12, fill: "#64748b" }}
                                                    />
                                                    <YAxis
                                                        type="category"
                                                        dataKey="labelName"
                                                        width={200}
                                                        tickFormatter={(v) => truncate(v, 28)}
                                                        tick={{ fontSize: 12, fill: "#334155", fontWeight: 500 }}
                                                    />
                                                    <Tooltip content={<CustomBarTooltip />} />
                                                    <Bar
                                                        dataKey="totalOccurrences"
                                                        name="Occurrences"
                                                        radius={[0, 6, 6, 0]}
                                                        barSize={22}
                                                    >
                                                        {analytics.charts.horizontalBar.map((entry, idx) => (
                                                            <Cell
                                                                key={entry.labelId}
                                                                fill={CHART_COLORS[idx % CHART_COLORS.length]}
                                                            />
                                                        ))}
                                                    </Bar>
                                                </BarChart>
                                            </ResponsiveContainer>
                                        </div>
                                    </div>
                                )}

                                {/* Tab 2: Pie Distribution */}
                                {activeChartTab === "pie_distribution" && (
                                    <div>
                                        <div className="card-header">
                                            <div>
                                                <h2 className="card-title">Topic Share Distribution</h2>
                                                <p className="card-subtitle">
                                                    Proportional share of technology development directions across {analytics.resource.name}
                                                </p>
                                            </div>
                                        </div>
                                        <div className="chart-box-tall" style={{ height: 420 }}>
                                            <ResponsiveContainer width="100%" height="100%">
                                                <PieChart>
                                                    <Pie
                                                        data={analytics.charts.pieDistribution}
                                                        dataKey="value"
                                                        nameKey="name"
                                                        cx="50%"
                                                        cy="45%"
                                                        innerRadius={74}
                                                        outerRadius={132}
                                                        paddingAngle={2.5}
                                                    >
                                                        {analytics.charts.pieDistribution.map((entry, idx) => (
                                                            <Cell
                                                                key={entry.name}
                                                                fill={CHART_COLORS[idx % CHART_COLORS.length]}
                                                            />
                                                        ))}
                                                    </Pie>
                                                    <Tooltip
                                                        contentStyle={{
                                                            borderRadius: 10,
                                                            border: "1px solid #e2e8f0",
                                                            boxShadow: "0 6px 18px rgba(15,23,42,0.08)"
                                                        }}
                                                        formatter={(value, name, props) => [
                                                            `${value} occurrences (${props.payload.sharePercent}%)`,
                                                            name
                                                        ]}
                                                    />
                                                    <Legend
                                                        verticalAlign="bottom"
                                                        height={64}
                                                        formatter={(value) => truncate(value, 28)}
                                                        wrapperStyle={{ fontSize: "12px" }}
                                                    />
                                                </PieChart>
                                            </ResponsiveContainer>
                                        </div>
                                    </div>
                                )}

                                {/* Tab 3: Coverage Radar */}
                                {activeChartTab === "coverage_radar" && (
                                    <div>
                                        <div className="card-header">
                                            <div>
                                                <h2 className="card-title">Trend Depth vs. Newsletter Reach</h2>
                                                <p className="card-subtitle">
                                                    Compares total mentions against distinct newsletter appearances for the leading directions
                                                </p>
                                            </div>
                                        </div>
                                        <div className="chart-box-tall" style={{ height: 420 }}>
                                            <ResponsiveContainer width="100%" height="100%">
                                                <RadarChart
                                                    cx="50%"
                                                    cy="50%"
                                                    outerRadius="74%"
                                                    data={analytics.charts.coverageComparison}
                                                >
                                                    <PolarGrid stroke="#e2e8f0" />
                                                    <PolarAngleAxis
                                                        dataKey="shortName"
                                                        tick={{ fontSize: 12, fill: "#334155" }}
                                                    />
                                                    <PolarRadiusAxis
                                                        allowDecimals={false}
                                                        tick={{ fontSize: 11, fill: "#64748b" }}
                                                    />
                                                    <Radar
                                                        name="Total Occurrences"
                                                        dataKey="occurrences"
                                                        stroke="#2563eb"
                                                        fill="#2563eb"
                                                        fillOpacity={0.28}
                                                    />
                                                    <Radar
                                                        name="Distinct Newsletters"
                                                        dataKey="newsletters"
                                                        stroke="#059669"
                                                        fill="#059669"
                                                        fillOpacity={0.25}
                                                    />
                                                    <Legend />
                                                    <Tooltip
                                                        contentStyle={{
                                                            borderRadius: 10,
                                                            border: "1px solid #e2e8f0"
                                                        }}
                                                    />
                                                </RadarChart>
                                            </ResponsiveContainer>
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Detailed Label Breakdown Table */}
                            <div className="card card-padded">
                                <div className="card-header">
                                    <div>
                                        <h2 className="card-title">All Tracked Directions for {analytics.resource.name}</h2>
                                        <p className="card-subtitle">
                                            Complete breakdown of identified technology trends ordered by frequency
                                        </p>
                                    </div>
                                </div>

                                <div className="data-table-wrap">
                                    <table className="data-table">
                                        <thead>
                                            <tr>
                                                <th>Label Name</th>
                                                <th>Description</th>
                                                <th>Occurrences</th>
                                                <th>Newsletters</th>
                                                <th>Share</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {analytics.allLabels.map((lbl) => (
                                                <tr key={lbl.labelId}>
                                                    <td style={{ minWidth: 200 }}>
                                                        <strong>{lbl.labelName}</strong>
                                                    </td>
                                                    <td>{lbl.labelDescription}</td>
                                                    <td className="mono" style={{ fontWeight: 700, color: "#2563eb" }}>
                                                        {lbl.totalOccurrences}
                                                    </td>
                                                    <td className="mono">{lbl.newsletterCount}</td>
                                                    <td className="mono">{lbl.sharePercent}%</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </>
                    )}
                </div>
            )}
        </div>
    );
}
